// The header: the heading, the ? button with the instructions, and the Google Drive button

import { test } from "node:test";
import { openBrowser } from "./helpers.mjs";

test("the ? button", async t => {
    const page = await openBrowser(t);
    await page.openWith();
    const state = () => page.run(() => ({
        isShown: document.getElementById("instructions").checkVisibility(),
        ariaExpanded: document.getElementById("helpBtn").getAttribute("aria-expanded")
    }));

    await page.checkEqual("the instructions are hidden at first", await state(), { isShown: false, ariaExpanded: "false" });
    await page.click("#helpBtn");
    await page.checkEqual("clicking it shows them", await state(), { isShown: true, ariaExpanded: "true" });
    await page.click("#helpBtn");
    await page.checkEqual("clicking it again hides them", await state(), { isShown: false, ariaExpanded: "false" });
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the header fits on every screen size", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    // the text of the Google Drive button, and so its width, depends on the connection
    const connections = {
        "not connected": {},
        "connected": { gat: "test-token", gdriveTokenExpiresAt: "2099-01-01T00:00:00.000Z" },
        "needs to reconnect": { gat: "test-token", gdriveTokenExpiresAt: "2020-01-01T00:00:00.000Z" }
    };
    const buttons = []; // the text and the color of the dot for each
    for (const [connection, savedData] of Object.entries(connections)) {
        await page.openWith(savedData);
        const problems = [];
        for (const width of [320, 375, 430, 600, 768, 800, 850, 900, 950, 1000, 1001, 1100, 1280, 1600]) {
            await page.setSize(width, 800);
            const problem = await page.run(() => {
                const [heading, help, drive] = ["h1", "#helpBtn", "#gdriveBtn"]
                    .map(selector => document.querySelector(selector).getBoundingClientRect());
                const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
                if (overlaps(heading, help) || overlaps(heading, drive) || overlaps(help, drive)) return "overlap";
                if (heading.height > 50) return "the heading takes up two lines";
                if (document.documentElement.scrollWidth > innerWidth) return "wider than the screen";
                return null;
            });
            if (problem) {
                problems.push(`${width}: ${problem}`);
            }
        }
        await page.checkEqual(connection, problems, []);
        buttons.push(await page.run(() => {
            const button = document.getElementById("gdriveBtn");
            const dot = getComputedStyle(button, "::before");
            return [button.textContent.trim(), dot.content === "none" ? null : dot.backgroundColor];
        }));
    }
    await page.checkEqual("the button shows the state with its text and a dot", buttons,
        [["Connect to", null], ["Syncing with", "rgb(76, 175, 80)"], ["Reconnect to", "rgb(255, 152, 0)"]]);
});
