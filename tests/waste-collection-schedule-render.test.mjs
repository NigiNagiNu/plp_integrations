import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import express from "express";
import puppeteer from "puppeteer-core";

test(
  "Waste collection supports a black background without losing category colors",
  { skip: !process.env.WASTE_BROWSER_TESTS, timeout: 30000 },
  async () => {
    const app = express();
    const items = [
      { type: "Papiertonne", category: "paper" },
      { type: "Biotonne", category: "organic" },
      { type: "Gelbe Tonne", category: "recycling" },
      { type: "Restmülltonne", category: "residual" },
      { type: "Sperrmüll", category: "bulky" },
      { type: "Glas", category: "glass" },
      { type: "Schadstoffe", category: "hazard" },
      { type: "Problemmüllsammlung", category: "problem" },
    ];
    app.get("/waste/api/data", (request, response) => {
      const groups = [
        { date: "2026-07-24", daysUntil: 1, items: items.slice(0, 2) },
        { date: "2026-07-25", daysUntil: 2, items: items.slice(2, 4) },
        { date: "2026-07-26", daysUntil: 3, items: items.slice(4) },
      ];
      response.json({
        groups: request.query.daysAhead === "1" ? [] : groups.slice(0, Number(request.query.limit) || 8),
        nextByType: request.query.typeDaysAhead === "1"
          ? []
          : items.map((item) => ({ ...item, date: "2026-07-24", daysUntil: 1 })),
        week: [{ date: "2026-07-24", items }],
        updatedAt: "2026-07-23T12:00:00Z",
        timeZone: "Europe/Berlin",
        showWeekStrip: true,
        showSource: true,
        source: "manual",
      });
    });
    app.use("/assets", express.static(fileURLToPath(new URL("../public/", import.meta.url))));
    app.use("/waste", express.static(fileURLToPath(new URL("../applications/waste-collection-schedule/", import.meta.url))));
    const server = await new Promise((resolve) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
      });
      for (const [settings, expectedTheme] of [
        [{ color: "blue-light" }, "blue-light"],
        [{ color: "blue-light", invertColors: false }, "blue-light"],
        [{ color: "blue-light", invertColors: "false" }, "blue-light"],
        [{ color: "blue-dark", invertColors: false }, "blue-dark"],
        [{ color: "blue-light", invertColors: true }, "dark"],
        [{ color: "blue-light", invertColors: "true" }, "dark"],
        [{ color: "dark", invertColors: false }, "dark"],
      ]) {
        const page = await browser.newPage();
        await page.goto(`${origin}/waste/render.html`);
        await page.evaluate((settings) => {
          window.postMessage({ type: "INIT", data: { meta: { language: "en", pluginManifest: { language: ["en", "de"] }, pluginSettings: settings } } }, location.origin);
        }, settings);
        await page.waitForFunction(() =>
          document.querySelector("#website-has-loaded") &&
          document.querySelector(".bin-card.category-paper")
        );
        const result = await page.evaluate(() => {
          const paper = document.querySelector(".bin-card.category-paper");
          return {
            theme: document.body.className,
            background: getComputedStyle(document.body).backgroundColor,
            foreground: getComputedStyle(paper.querySelector(".bin-date")).color,
            marker: getComputedStyle(paper.querySelector(".bin-body")).fill,
            markerBorder: getComputedStyle(paper.querySelector(".bin-body")).stroke,
            label: paper.querySelector(".bin-type").textContent,
            date: paper.querySelector(".bin-date").dateTime,
            count: document.querySelectorAll(".bin-card").length,
            types: [...document.querySelectorAll(".bin-type")].map((element) => element.textContent),
            verticallyStacked: [...document.querySelectorAll(".bin-card")].every((element, index, cards) =>
              index === 0 || element.getBoundingClientRect().top >= cards[index - 1].getBoundingClientRect().bottom
            ),
            recyclingText: getComputedStyle(document.querySelector(".category-recycling .bin-date")).color,
            recyclingColor: getComputedStyle(document.querySelector(".category-recycling .bin-body")).fill,
            problemColor: getComputedStyle(document.querySelector(".category-problem .bin-body")).fill,
            epd: JSON.parse(document.querySelector('meta[name="paperless:epd-optimize"]').content),
          };
        });
        assert.ok(result.theme.split(" ").includes(expectedTheme));
        assert.equal(result.label, "Paper");
        assert.equal(result.date, "2026-07-24");
        assert.equal(result.count, 8);
        assert.deepEqual(result.types, ["Paper", "Organic", "Recycling", "Residual", "Bulky waste", "Glas", "Schadstoffe", "Problem waste"]);
        assert.equal(result.verticallyStacked, true);
        assert.equal(result.recyclingColor, "rgb(153, 153, 0)");
        assert.equal(result.problemColor, "rgb(255, 0, 0)");
        assert.equal(result.epd.palette, "spectra6OriginalPalette");
        assert.equal(result.epd.canvasDitherOptions.ditheringType, "errorDiffusion");
        if (expectedTheme === "dark") {
          assert.equal(result.background, "rgb(0, 0, 0)");
          assert.equal(result.foreground, "rgb(255, 255, 255)");
          assert.equal(result.recyclingText, "rgb(255, 255, 255)");
          assert.equal(result.marker, "rgb(0, 0, 255)");
          assert.equal(result.markerBorder, "rgb(255, 255, 255)");
        } else {
          assert.equal(result.background, "rgb(255, 255, 255)");
          const foreground = expectedTheme === "blue-dark" ? "rgb(0, 0, 255)" : "rgb(0, 0, 0)";
          assert.equal(result.foreground, foreground);
          assert.equal(result.recyclingText, foreground);
          assert.equal(result.marker, "rgb(0, 0, 255)");
          assert.equal(result.markerBorder, "rgb(0, 0, 0)");
        }
        if (settings.invertColors === true) {
          const { createCanvas, loadImage } = await import("@napi-rs/canvas");
          const { ditherImage, replaceColors, spectra6OriginalPalette, suggestCanvasProcessingOptions } = await import("epdoptimize");
          const { width, height } = page.viewport();
          const input = createCanvas(width, height);
          const dithered = createCanvas(width, height);
          const device = createCanvas(width, height);
          input.getContext("2d").drawImage(await loadImage(await page.screenshot()), 0, 0);
          const suggestion = suggestCanvasProcessingOptions(input, spectra6OriginalPalette, { intent: result.epd.intent });
          if (suggestion.ditherOptions.toneMapping?.saturation === -1) {
            suggestion.ditherOptions.toneMapping = { ...suggestion.ditherOptions.toneMapping, saturation: 0 };
          }
          await ditherImage(input, dithered, { ...suggestion.ditherOptions, ...result.epd.canvasDitherOptions, palette: spectra6OriginalPalette });
          replaceColors(dithered, device, spectra6OriginalPalette);
          const rect = await page.$eval(".category-recycling .bin-body", (element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
          });
          const x = Math.floor(rect.x + rect.width * 0.3);
          const y = Math.floor(rect.y + rect.height * 0.1);
          const w = Math.floor(rect.width * 0.3);
          const h = Math.floor(rect.height * 0.2);
          assert.ok(w > 0 && h > 0);
          const pixels = device.getContext("2d").getImageData(x, y, w, h).data;
          const colors = [0, 0];
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] === 0 && pixels[i + 1] === 0 && pixels[i + 2] === 0) colors[0]++;
            if (pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 0) colors[1]++;
          }
          assert.ok(colors.every((count) => count >= w * h * 0.1), `Missing dark yellow mixture: ${colors}`);
          await page.evaluate(() => {
            window.postMessage({
              type: "INIT",
              data: { meta: { pluginSettings: { color: "blue-light", invertColors: false } } },
            }, location.origin);
          });
          await page.waitForFunction(() => document.body.classList.contains("blue-light"));
          assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
        }
        await page.close();
      }
      const emptyNext = await browser.newPage();
      await emptyNext.goto(`${origin}/waste/render.html?daysAhead=1`);
      await emptyNext.waitForFunction(() =>
        document.querySelector("#website-has-loaded") &&
        document.querySelectorAll(".bin-card").length === 8
      );
      assert.equal(await emptyNext.$eval("#next-date", (element) => element.textContent), "");
      assert.ok(await emptyNext.$eval("#next-when", (element) => element.textContent.trim().length > 0));
      await emptyNext.close();

      const emptyTypes = await browser.newPage();
      await emptyTypes.goto(`${origin}/waste/render.html?typeDaysAhead=1`);
      await emptyTypes.waitForFunction(() => document.querySelector("#website-has-loaded") && document.querySelector(".bin-empty"));
      assert.equal(await emptyTypes.$$eval(".bin-card", (cards) => cards.length), 0);
      await emptyTypes.close();

      const german = await browser.newPage();
      await german.goto(`${origin}/waste/render.html`);
      await german.evaluate(() => {
        window.postMessage({ type: "INIT", data: { meta: { language: "de", pluginManifest: { language: ["en", "de"] } } } }, location.origin);
      });
      await german.waitForFunction(() => document.querySelector("#website-has-loaded") && document.querySelectorAll(".bin-card").length === 8);
      assert.deepEqual(await german.$$eval(".bin-type", (elements) => elements.map((element) => element.textContent)),
        ["Papier", "Bio", "Wertstoff", "Restmüll", "Sperrmüll", "Glas", "Schadstoffe", "Problemmüll"]);
      await german.close();

      const views = await browser.newPage();
      await views.goto(`${origin}/waste/render.html`);
      const updateView = async (upcomingView, limit) => {
        await views.evaluate(({ upcomingView, limit }) => {
          window.postMessage({
            type: "INIT",
            data: { meta: { language: "en", pluginManifest: { language: ["en", "de"] }, pluginSettings: { upcomingView, limit } } },
          }, location.origin);
        }, { upcomingView, limit });
      };
      await updateView("table", 1);
      await views.waitForFunction(() => document.querySelector("#website-has-loaded") && document.querySelectorAll(".upcoming-row").length === 1);
      assert.equal(await views.$$eval(".bin-card", (cards) => cards.length), 0);
      assert.equal(await views.$eval(".row-date-text", (element) => element.textContent), "Jul 24");
      assert.equal(await views.$eval(".row-day", (element) => element.textContent), "Tomorrow");
      assert.deepEqual(await views.$$eval(".row-type-label", (elements) => elements.map((element) => element.textContent)),
        ["Papiertonne", "Biotonne"]);
      assert.equal(await views.$eval("#upcoming-label", (element) => element.textContent), "Upcoming");

      await updateView("bins", 1);
      await views.waitForFunction(() => document.querySelectorAll(".bin-card").length === 8);
      assert.equal(await views.$$eval(".upcoming-row", (rows) => rows.length), 0);
      assert.equal(await views.$eval("#upcoming-label", (element) => element.textContent), "Next by waste type");

      await updateView("table", 2);
      await views.waitForFunction(() => document.querySelectorAll(".upcoming-row").length === 2);
      assert.deepEqual(await views.$$eval(".row-date-text", (elements) => elements.map((element) => element.textContent)),
        ["Jul 24", "Jul 25"]);
      await views.close();

      const emptyTable = await browser.newPage();
      await emptyTable.goto(`${origin}/waste/render.html?upcomingView=table&daysAhead=1`);
      await emptyTable.waitForFunction(() => document.querySelector("#website-has-loaded") && document.querySelector(".bin-empty"));
      assert.equal(await emptyTable.$$eval(".bin-card, .upcoming-row", (rows) => rows.length), 0);
      assert.equal(await emptyTable.$eval("#upcoming-label", (element) => element.dataset.i18n), "upcoming");
      await emptyTable.close();

      for (const [width, height] of [[800, 480], [480, 800]]) {
        for (const color of ["blue-light", "dark"]) {
          const page = await browser.newPage();
          await page.setViewport({ width, height });
          await page.goto(`${origin}/waste/render.html?upcomingView=table&limit=2&color=${color}`);
          await page.waitForFunction(() => document.querySelector("#website-has-loaded") && document.querySelectorAll(".upcoming-row").length === 2);
          const paper = await page.$eval(".row-type.category-paper", (element) => ({
            label: getComputedStyle(element).color,
            dot: getComputedStyle(element.querySelector(".row-dot")).backgroundColor,
          }));
          if (color === "dark") {
            assert.equal(paper.label, "rgb(255, 255, 255)");
            assert.equal(paper.dot, "rgb(0, 0, 255)");
          }
          await page.close();
        }
      }
    } finally {
      await browser?.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
