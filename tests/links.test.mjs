// The attachments panel, and links as attachments

import { test } from "node:test";
import { isUuid, makeSongLists, openBrowser } from "./helpers.mjs";

test("adding and changing links", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists();
    songLists[0].songs[0].name = 'Minuet "in" <b>G</b>';
    await page.openWith({ songLists });

    await page.openAttachments();
    await page.checkEqual("the panel shows the song name, never as HTML",
        await page.text("#attachmentsHeading"), 'Attachments for "Minuet "in" <b>G</b>"');

    await page.click("#linkUrl");
    await page.type("youtube.com/watch?v=abc");
    await page.pressKey("Enter");
    const [link] = await page.savedAttachments();
    await page.checkEqual("https:// and a name are added if left out", { ...link, id: "" },
        { id: "", type: "link", name: "youtube.com", url: "https://youtube.com/watch?v=abc" });
    await page.check("the link has an id", isUuid(link.id));
    await page.checkEqual("the 📎 button shows the number of attachments", await page.allTexts(".attachment-count"), ["1", ""]);
    await page.checkEqual("the form is emptied", await page.run(() => document.getElementById("linkUrl").value), "");

    await page.click("#linkUrl");
    await page.type("http://example.com/a.pdf");
    await page.click("#linkName");
    await page.type("<img src=x onerror=alert(1)>");
    await page.click("#addLinkForm button");
    await page.checkEqual("names are never treated as HTML",
        await page.allTexts(".attachment-name"), ["youtube.com", "<img src=x onerror=alert(1)>"]);
    await page.checkEqual("links open in a new tab without access to this page", await page.run(() => {
        const { href, target, rel } = document.querySelector("#attachmentList a");
        return { href, target, rel };
    }), { href: "https://youtube.com/watch?v=abc", target: "_blank", rel: "noopener noreferrer" });

    page.promptText = "  Lesson video ";
    await page.click("#attachmentList .list-btn", 0);
    await page.checkEqual("renaming", (await page.savedAttachments())[0].name, "Lesson video");

    page.acceptDialogs = false;
    await page.click("#attachmentList .delete-btn", 1);
    await page.checkEqual("removing can be cancelled", (await page.savedAttachments()).length, 2);
    page.acceptDialogs = true;
    await page.click("#attachmentList .delete-btn", 1);
    await page.checkEqual("removing", (await page.savedAttachments()).map(({ name }) => name), ["Lesson video"]);

    await page.pressKey("Escape");
    await page.check("Esc closes the panel", !await page.isAttachmentsPanelOpen());
    await page.reload();
    await page.checkEqual("attachments are still there after reloading", await page.allTexts(".attachment-count"), ["1", ""]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("which web addresses are accepted", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();

    const refused = [
        "javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "javascript:1", "data:text/html,<script>1</script>",
        "blob:https://example.com/1", "file:///etc/passwd", "ftp://example.com", "mailto:someone@example.com", "word", "two words"
    ];
    for (const address of refused) {
        page.dialogs.length = 0;
        await page.run(address => {
            document.getElementById("linkUrl").value = address;
            document.getElementById("addLinkForm").requestSubmit();
        }, address);
        await page.check(`refuses ${JSON.stringify(address)}`,
            page.dialogs.length === 1 && (await page.savedAttachments()).length === 0, page.dialogs);
    }

    const accepted = {
        "www.imslp.org": "https://www.imslp.org/",
        "example.com:8080/x": "https://example.com:8080/x",
        "http://localhost:3000": "http://localhost:3000/",
        "HTTPS://Example.com/Page": "https://example.com/Page"
    };
    for (const [address, expected] of Object.entries(accepted)) {
        await page.checkEqual(`accepts ${address}`, await page.run(address => parseTypedWebAddress(address)?.href, address), expected);
    }

    // unsafe addresses could also arrive in the song lists from Google Drive
    await page.openWith({ songLists: makeSongLists([{ id: "bad", type: "link", name: "Bad", url: "javascript:alert(1)" }]) });
    await page.openAttachments();
    await page.checkEqual("an unsafe address that is already saved is not shown as a link",
        [await page.count("#attachmentList a"), await page.text(".attachment-name")], [0, "Bad"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("songs and their attachments", async t => {
    const page = await openBrowser(t);
    const links = ["one", "two"].map(name => ({ id: name, type: "link", name, url: "https://example.com/" }));
    await page.openWith({ songLists: makeSongLists(links) });

    await page.click(".add-song-btn");
    await page.openAttachments(2);
    await page.check("a song without a name can't have attachments", !await page.isAttachmentsPanelOpen());
    await page.checkEqual("a message says why", await page.text("#toast"), "Enter a song name first");
    await page.type("Brand new"); // the name box has the focus now
    await page.openAttachments(2);
    await page.click("#linkUrl");
    await page.type("example.com");
    await page.pressKey("Enter");
    const newSong = (await page.savedLists())[0].songs[2];
    await page.check("adding to a song that isn't saved yet saves both",
        newSong?.name === "Brand new" && newSong.attachments.length === 1, newSong);

    await page.run(() => renderSongTable(getCurrentList().songs));
    await page.check("redrawing the song table closes the panel", !await page.isAttachmentsPanelOpen());

    page.acceptDialogs = false;
    page.dialogs.length = 0;
    await page.click(".row-actions .delete-btn", 0);
    await page.clickInListMenu("#deleteListBtn");
    await page.checkEqual("deleting a song or list with attachments asks first, and says how many", page.dialogs, [
        'Are you sure you want to delete the song "Minuet" and its 2 attachments? This cannot be undone.',
        'Are you sure you want to delete the song list "Recital" and its 3 songs (with 3 attachments)? This cannot be undone.'
    ]);
    await page.checkEqual("cancelling keeps them", (await page.savedLists())[0].songs.length, 3);
    page.acceptDialogs = true;
    await page.click(".row-actions .delete-btn", 0);
    await page.checkEqual("confirming deletes the song", (await page.savedLists())[0].songs.map(({ name }) => name),
        ["Csardas", "Brand new"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});
