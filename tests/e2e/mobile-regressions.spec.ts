import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "playwright/test";

type TestProject = {
    contractor: string;
    coordinates?: {
        lat: number;
        lng: number;
    };
    sources: Array<{
        source: string;
        tru?: string;
        materialDetails?: unknown[];
    }>;
};

const projects = JSON.parse(readFileSync(resolve(process.cwd(), "projects.json"), "utf8")) as TestProject[];
const materialProject = projects.find((project) =>
    project.coordinates &&
    project.sources.some((source) =>
        source.source === "nyc_dep_acp7" &&
        source.tru &&
        (source.materialDetails?.length ?? 0) > 0,
    ));
const materialSource = materialProject?.sources.find((source) =>
    source.source === "nyc_dep_acp7" &&
    source.tru &&
    (source.materialDetails?.length ?? 0) > 0,
);

if (!materialProject || !materialSource?.tru) {
    throw new Error("Could not find a geocoded ACP7 project with material details for mobile regression tests.");
}

const materialSearchQuery = materialSource.tru;

async function openSearchResults(page: Page): Promise<void> {
    await page.goto("/?e2e=1", { waitUntil: "networkidle" });
    await expect(page.locator("#search-input")).toBeVisible();

    await page.locator("#search-input").tap();
    await page.locator("#search-input").fill(materialSearchQuery);
    await expect(page.locator("#search-results:not([hidden]) .result-item").first()).toBeVisible();
}

async function openMaterialPopup(page: Page): Promise<void> {
    await openSearchResults(page);
    await page.locator("#search-results .result-item").first().tap();
    await expect(page.locator(".maplibregl-popup .project-popup")).toBeVisible();
}

async function getMapZoom(page: Page): Promise<number> {
    const zoom = await page.evaluate(() => window.__asbestosMapDebug?.getZoom() ?? null);
    expect(zoom).not.toBeNull();
    return zoom as number;
}

test("mobile search stays pinned above the map", async ({ page }) => {
    await openSearchResults(page);

    const layout = await page.evaluate(() => {
        const header = document.querySelector(".header") as HTMLElement;
        const map = document.querySelector("#map-container") as HTMLElement;
        const input = document.querySelector("#search-input") as HTMLInputElement;
        const results = document.querySelector("#search-results") as HTMLElement;
        const viewportTop = window.visualViewport?.offsetTop ?? 0;
        const viewportHeight = window.visualViewport?.height ?? window.innerHeight;

        return {
            bodyScrollX: window.scrollX,
            bodyScrollY: window.scrollY,
            header: header.getBoundingClientRect().toJSON(),
            input: input.getBoundingClientRect().toJSON(),
            inputFontSize: window.getComputedStyle(input).fontSize,
            map: map.getBoundingClientRect().toJSON(),
            results: results.getBoundingClientRect().toJSON(),
            viewportBottom: viewportTop + viewportHeight,
            viewportTop,
        };
    });

    expect(layout.bodyScrollX).toBe(0);
    expect(layout.bodyScrollY).toBe(0);
    expect(Math.abs(layout.header.top - layout.viewportTop)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.map.top - layout.header.bottom)).toBeLessThanOrEqual(1);
    expect(layout.input.top).toBeGreaterThanOrEqual(layout.header.top);
    expect(layout.results.top).toBeGreaterThanOrEqual(layout.input.bottom);
    expect(layout.results.bottom).toBeLessThanOrEqual(layout.viewportBottom + 1);
    expect(layout.inputFontSize).toBe("16px");
});

test("mobile search result opens popup and material details expand", async ({ page }) => {
    await openMaterialPopup(page);

    await page.locator(".project-popup__extended-summary").first().tap();
    await expect(page.locator(".project-popup__extended-details").first()).toHaveJSProperty("open", true);

    const materialSummary = page.locator(".project-popup__materials-summary").first();
    await expect(materialSummary).toBeVisible();
    await materialSummary.tap();

    await expect(page.locator(".project-popup__materials").first()).toHaveJSProperty("open", true);
    await expect(page.locator(".maplibregl-popup .project-popup")).toBeVisible();

    const postTapState = await page.evaluate(() => {
        const summary = document.querySelector(".project-popup__materials-summary") as HTMLElement;
        return {
            bodyScrollY: window.scrollY,
            materialSummaryHeight: summary.getBoundingClientRect().height,
        };
    });

    expect(postTapState.bodyScrollY).toBe(0);
    expect(postTapState.materialSummaryHeight).toBeGreaterThanOrEqual(32);
});

test("pinch-style wheel over search results zooms the map instead of the page", async ({ page }) => {
    await openSearchResults(page);
    const startingZoom = await getMapZoom(page);

    const eventState = await page.evaluate(() => {
        const results = document.querySelector("#search-results") as HTMLElement;
        const rect = results.getBoundingClientRect();
        const event = new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + (rect.width / 2),
            clientY: rect.top + 20,
            ctrlKey: true,
            deltaY: -300,
        });

        return {
            prevented: !results.dispatchEvent(event),
            scrollY: window.scrollY,
        };
    });

    expect(eventState.prevented).toBe(true);
    expect(eventState.scrollY).toBe(0);
    await expect.poll(() => getMapZoom(page)).toBeGreaterThan(startingZoom + 0.05);
});

test("two-finger pinch over popup zooms the map without closing material controls", async ({ page }) => {
    await openMaterialPopup(page);
    await page.locator(".project-popup__extended-summary").first().tap();
    await page.locator(".project-popup__materials-summary").first().tap();
    await expect(page.locator(".project-popup__materials").first()).toHaveJSProperty("open", true);

    const supportsSyntheticTouch = await page.evaluate(() =>
        typeof Touch === "function" && typeof TouchEvent === "function");
    test.skip(!supportsSyntheticTouch, "This browser does not expose synthetic Touch/TouchEvent constructors.");

    const startingZoom = await getMapZoom(page);
    const eventState = await page.evaluate(() => {
        const popup = document.querySelector(".maplibregl-popup") as HTMLElement;
        const rect = popup.getBoundingClientRect();
        const centerX = rect.left + (rect.width / 2);
        const centerY = rect.top + (rect.height / 2);

        const makeTouch = (identifier: number, x: number, y: number): Touch => new Touch({
            clientX: x,
            clientY: y,
            force: 1,
            identifier,
            pageX: x,
            pageY: y,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            screenX: x,
            screenY: y,
            target: popup,
        });
        const dispatchTouch = (type: string, touches: Touch[]): boolean => !popup.dispatchEvent(new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            changedTouches: touches,
            targetTouches: touches,
            touches,
        }));

        const startTouches = [
            makeTouch(1, centerX - 30, centerY),
            makeTouch(2, centerX + 30, centerY),
        ];
        const moveTouches = [
            makeTouch(1, centerX - 65, centerY),
            makeTouch(2, centerX + 65, centerY),
        ];

        const startPrevented = dispatchTouch("touchstart", startTouches);
        const movePrevented = dispatchTouch("touchmove", moveTouches);

        return {
            movePrevented,
            scrollY: window.scrollY,
            startPrevented,
        };
    });

    expect(eventState.startPrevented).toBe(true);
    expect(eventState.movePrevented).toBe(true);
    expect(eventState.scrollY).toBe(0);
    await expect.poll(() => getMapZoom(page)).toBeGreaterThan(startingZoom + 0.05);
    await expect(page.locator(".project-popup__materials").first()).toHaveJSProperty("open", true);
    await expect(page.locator(".maplibregl-popup .project-popup")).toBeVisible();
});
