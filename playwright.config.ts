import { defineConfig, devices, type PlaywrightTestConfig } from "playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3100";

const config: PlaywrightTestConfig = {
    testDir: "./tests/e2e",
    timeout: 30_000,
    expect: {
        timeout: 5_000,
    },
    fullyParallel: false,
    reporter: "list",
    use: {
        baseURL,
        screenshot: "only-on-failure",
        trace: "retain-on-failure",
    },
    projects: [
        {
            name: "mobile-chromium",
            use: {
                ...devices["iPhone 13"],
                browserName: "chromium",
            },
        },
    ],
};

if (!process.env.PLAYWRIGHT_BASE_URL) {
    config.webServer = {
        command: "npm run build:full && PORT=3100 node dist/app.js",
        url: `${baseURL}/`,
        reuseExistingServer: true,
        timeout: 120_000,
    };
}

export default defineConfig(config);
