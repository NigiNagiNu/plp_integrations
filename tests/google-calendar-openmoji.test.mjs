import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import express from "express";
import puppeteer from "puppeteer-core";

test(
  "Google Calendar displays OpenMoji icons with independent fallbacks",
  { skip: !process.env.CALENDAR_BROWSER_TESTS, timeout: 30000 },
  async () => {
    const app = express();
    app.use("/assets", express.static(fileURLToPath(new URL("../public/", import.meta.url))));
    app.use("/google-calendar", express.static(fileURLToPath(new URL("../applications/google-calendar/", import.meta.url))));
    const server = await new Promise((resolve) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const events = [
      { summary: "Zahnarzt", start: { dateTime: "2026-07-24T11:00:00+02:00" } },
      { summary: "[icon:medical] Physio", start: { dateTime: "2026-07-24T13:00:00+02:00" } },
      { summary: "[icon:work] Arbeit", start: { dateTime: "2026-07-24T15:00:00+02:00" } },
      { summary: "Geburtstag", start: { dateTime: "2026-07-24T16:00:00+02:00" } },
      { summary: "[icon:birthday] Party", start: { dateTime: "2026-07-24T17:00:00+02:00" } },
      { summary: "Todestag Oma", start: { dateTime: "2026-07-24T18:00:00+02:00" } },
      { summary: "GEDENKTAG", start: { dateTime: "2026-07-24T19:00:00+02:00" } },
      { summary: "[icon:headstone] Erinnerung", start: { dateTime: "2026-07-24T20:00:00+02:00" } },
      { summary: "Todestag mit Geschenk", description: "[icon:birthday]", start: { dateTime: "2026-07-24T21:00:00+02:00" } },
      { summary: "Todestagung", start: { dateTime: "2026-07-24T22:00:00+02:00" } },
    ];
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
      });
      for (const mode of ["normal", "dark", "blue-dark", "iconoir", "iconoir-dark", "missing-medical", "missing-birthday", "missing-headstone", "missing-medical-dark", "missing-birthday-dark", "missing-headstone-dark", "automatic-disabled", "disabled"]) {
        const page = await browser.newPage();
        const errors = [];
        const pageErrors = [];
        const openMojiRequests = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text());
        });
        await page.setRequestInterception(true);
        page.on("request", (request) => {
          if (request.url().includes("/openmoji-")) openMojiRequests.push(request.url());
          if (request.url() === "https://cdn.jsdelivr.net/gh/iconoir-icons/iconoir@7.11.0/css/iconoir.css") {
            // Mirror Iconoir's generic pseudo-element for unknown icon names.
            void request.respond({
              status: 200,
              contentType: "text/css",
              body: "[class^='iconoir-']::before, [class*=' iconoir-']::before { content: ' '; display: block; background: currentColor; width: 1em; height: 1em; }",
            });
          } else if (!request.url().startsWith(origin) ||
              (mode.startsWith("missing-medical") && request.url().includes("openmoji-medical.svg")) ||
              (mode.startsWith("missing-birthday") && request.url().includes("openmoji-wrapped-gift.svg")) ||
              (mode.startsWith("missing-headstone") && request.url().includes("openmoji-headstone.svg"))) {
            void request.abort();
          } else {
            void request.continue();
          }
        });
        const settings = new URLSearchParams({
          view: "agenda-modern",
          now: "2026-07-24T08:00:00Z",
          dayRange: "1",
          color: mode === "blue-dark" ? "blue-dark" : mode.endsWith("dark") ? "dark" : "light",
          automaticEventIcons: String(mode !== "automatic-disabled"),
          showEventIcons: String(mode !== "disabled"),
        });
        await page.goto(`${origin}/google-calendar/render.html?${settings}`);
        await page.evaluate(({ events, iconSet }) => {
          window.postMessage({
            type: "INIT",
            cmd: "message",
            data: { events, meta: { pluginSettings: iconSet ? { eventIconSet: iconSet } : {} } },
          }, location.origin);
        }, { events, iconSet: mode.startsWith("iconoir") ? "iconoir" : "" });
        await page.waitForFunction(() =>
          document.querySelector("#website-has-loaded") &&
          document.querySelector("#app")?.textContent.includes("Zahnarzt")
        );

        const result = await page.evaluate(() => {
          const icons = (name) => [...document.querySelectorAll(`.pp-cal-event-icon[data-icon="${name}"]`)]
            .map((icon) => ({
              background: getComputedStyle(icon).backgroundImage,
              backgroundColor: getComputedStyle(icon).backgroundColor,
              filter: getComputedStyle(icon).filter,
              visibility: getComputedStyle(icon.querySelector("svg")).visibility,
            }));
          const work = document.querySelector('.pp-cal-event-icon[data-icon="suitcase"] svg');
          const eventIcon = (title) => {
            const event = [...document.querySelectorAll(".pp-cal-event")]
              .find((item) => item.querySelector(".pp-cal-event-title")?.textContent === title);
            return event?.querySelector(".pp-cal-event-icon")?.outerHTML || null;
          };
          return {
            medicalEnabled: document.documentElement.classList.contains("openmoji-medical-ready"),
            birthdayEnabled: document.documentElement.classList.contains("openmoji-birthday-ready"),
            headstoneEnabled: document.documentElement.classList.contains("openmoji-headstone-ready"),
            medical: icons("healthcare"),
            birthday: icons("birthday-cake"),
            headstone: [...document.querySelectorAll(".pp-cal-event-icon .iconoir-headstone")].map((icon) => ({
              background: getComputedStyle(icon).backgroundImage,
              backgroundColor: getComputedStyle(icon).backgroundColor,
              filter: getComputedStyle(icon).filter,
              beforeContent: getComputedStyle(icon, "::before").content,
              borderWidth: getComputedStyle(icon).borderTopWidth,
              height: icon.getBoundingClientRect().height,
            })),
            death: eventIcon("Todestag Oma"),
            memorial: eventIcon("GEDENKTAG"),
            manual: eventIcon("Erinnerung"),
            priority: eventIcon("Todestag mit Geschenk"),
            nonMatch: eventIcon("Todestagung"),
            work: work && getComputedStyle(work).visibility,
          };
        });
        if (mode === "disabled") {
          assert.deepEqual(result.medical, []);
          assert.deepEqual(result.birthday, []);
          assert.deepEqual(result.headstone, []);
          assert.equal(result.work, null);
        } else {
          assert.equal(result.work, "visible");
          const darkTheme = mode !== "blue-dark" && mode.endsWith("dark");
          for (const [name, filename] of [["medical", "openmoji-medical.svg"], ["birthday", "openmoji-wrapped-gift.svg"]]) {
            const enabled = !mode.startsWith("iconoir") && !mode.startsWith(`missing-${name}`);
            assert.equal(result[`${name}Enabled`], enabled);
            assert.equal(result[name].length, name === "medical"
              ? (mode === "automatic-disabled" ? 1 : 2)
              : (mode === "automatic-disabled" ? 2 : 3));
            for (const icon of result[name]) {
              assert.equal(icon.visibility, enabled ? "hidden" : "visible");
              if (enabled) {
                assert.ok(icon.background.includes(filename));
                assert.equal(icon.backgroundColor, darkTheme ? "rgba(0, 0, 0, 0)" : "rgb(255, 255, 255)");
                assert.equal(icon.filter.includes("drop-shadow"), darkTheme);
              } else {
                assert.equal(icon.filter, "none");
              }
            }
          }
          const headstoneEnabled = !mode.startsWith("iconoir") && !mode.startsWith("missing-headstone");
          assert.equal(result.headstoneEnabled, headstoneEnabled);
          assert.equal(result.headstone.length, mode === "automatic-disabled" ? 1 : 3);
          for (const icon of result.headstone) {
            assert.ok(icon.height > 0);
            assert.equal(icon.beforeContent, "none");
            if (headstoneEnabled) {
              assert.ok(icon.background.includes("openmoji-headstone.svg"));
              assert.equal(icon.backgroundColor, darkTheme ? "rgba(0, 0, 0, 0)" : "rgb(255, 255, 255)");
              assert.equal(icon.filter.includes("drop-shadow"), darkTheme);
            } else {
              assert.ok(parseFloat(icon.borderWidth) > 0);
              assert.equal(icon.filter, "none");
            }
          }
          assert.equal(Boolean(result.death), mode !== "automatic-disabled");
          assert.equal(Boolean(result.memorial), mode !== "automatic-disabled");
          assert.ok(result.manual?.includes("iconoir-headstone"));
          assert.ok(result.priority?.includes('data-icon="birthday-cake"'));
          assert.equal(result.nonMatch, null);
        }
        if (mode.startsWith("missing-")) {
          const name = mode.slice("missing-".length).replace(/-dark$/, "");
          assert.ok(errors.some((error) => error.includes(`OpenMoji ${name} icon could not be loaded`)));
        }
        if (mode.startsWith("iconoir")) assert.deepEqual(openMojiRequests, []);
        if (mode === "normal" || mode === "iconoir") {
          const choices = mode === "normal"
            ? [["iconoir", "visible"], ["openmoji", "hidden"]]
            : [["openmoji", "hidden"], ["iconoir", "visible"]];
          for (const [eventIconSet, visibility] of choices) {
            await page.evaluate((eventIconSet) => {
              window.postMessage({ type: "INIT", data: { meta: { pluginSettings: { eventIconSet } } } }, location.origin);
            }, eventIconSet);
            await page.waitForFunction((visibility) => {
              const icon = document.querySelector('.pp-cal-event-icon[data-icon="healthcare"] svg');
              return icon && getComputedStyle(icon).visibility === visibility;
            }, {}, visibility);
          }
        }
        assert.deepEqual(pageErrors, []);
        await page.close();
      }
    } finally {
      await browser?.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);

test(
  "Google Calendar uses icon colors only as a fallback",
  { skip: !process.env.CALENDAR_BROWSER_TESTS, timeout: 30000 },
  async () => {
    const app = express();
    app.use("/assets", express.static(fileURLToPath(new URL("../public/", import.meta.url))));
    app.use("/google-calendar", express.static(fileURLToPath(new URL("../applications/google-calendar/", import.meta.url))));
    const server = await new Promise((resolve) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const timed = (summary, hour, extra = {}) => ({
      summary,
      start: { dateTime: `2026-07-24T${hour}:00:00+02:00` },
      end: { dateTime: `2026-07-24T${hour}:50:00+02:00` },
      ...extra,
    });
    const events = [
      timed("Zahnarzt", "09"),
      timed("[icon:medical] Praxis", "10"),
      timed("Todestag", "11"),
      timed("[icon:headstone] Erinnerung", "12"),
      timed("Arzttermin blau", "13", { color: "#0000ff" }),
      timed("Gedenktag gruen", "14", { calendarColor: "#00ff00" }),
      timed("[icon:work] Gedenktag", "15"),
      timed("Geburtstag", "16"),
      timed("[icon:birthday] Feier", "17"),
      timed("Geburtstag blau", "18", { color: "#0000ff" }),
      { summary: "Gedenktag ganztags", start: { date: "2026-07-24" }, end: { date: "2026-07-25" } },
    ];
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
      });
      for (const mode of ["today-next", "iconoir", "dark", "agenda", "week", "week-dark", "week-no-source", "rolling-week", "rolling-week-dark", "icons-off", "automatic-off", "no-source"]) {
        const page = await browser.newPage();
        const noSource = mode === "no-source" || mode === "week-no-source";
        await page.setRequestInterception(true);
        page.on("request", (request) => {
          if (!request.url().startsWith(origin)) void request.abort();
          else void request.continue();
        });
        const settings = new URLSearchParams({
          view: mode === "week-no-source" ? "week" : ["agenda", "week", "rolling-week"].includes(mode.replace(/-dark$/, ""))
            ? mode.replace(/-dark$/, "") : "today-next",
          color: mode === "dark" || mode.endsWith("-dark") ? "dark" : "light",
          now: "2026-07-24T08:00:00Z",
          dayRange: "1",
          automaticEventIcons: String(mode !== "automatic-off"),
          showEventIcons: String(mode !== "icons-off"),
        });
        if (mode === "iconoir") settings.set("eventIconSet", "iconoir");
        await page.goto(`${origin}/google-calendar/render.html?${settings}`);
        await page.evaluate((events) => {
          window.postMessage({ type: "INIT", cmd: "message", data: { events } }, location.origin);
        }, noSource ? events.map(({ color, calendarColor, ...event }) => event) : events);
        await page.waitForFunction(() =>
          document.querySelector("#website-has-loaded") &&
          document.querySelector("#app")?.textContent.includes("Gedenktag gruen")
        );
        const result = await page.evaluate(() => {
          const eventStyle = (title) => {
            const event = [...document.querySelectorAll(".pp-cal-event")]
              .find((item) => item.querySelector(".pp-cal-event-title")?.textContent === title);
            if (!event) throw new Error(`Missing event: ${title}`);
            const style = getComputedStyle(event);
            const rect = event.getBoundingClientRect();
            return {
              border: style.borderLeftColor,
              background: style.backgroundColor,
              foreground: style.color,
              titleBackground: getComputedStyle(event.querySelector(".pp-cal-event-title")).backgroundColor,
              sourceColor: event.classList.contains("has-source-color"),
              rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            };
          };
          return {
            medical: eventStyle("Zahnarzt"),
            manualMedical: eventStyle("Praxis"),
            headstone: eventStyle("Todestag"),
            manualHeadstone: eventStyle("Erinnerung"),
            allDayHeadstone: eventStyle("Gedenktag ganztags"),
            googleEvent: eventStyle("Arzttermin blau"),
            googleCalendar: eventStyle("Gedenktag gruen"),
            birthday: eventStyle("Geburtstag"),
            manualBirthday: eventStyle("Feier"),
            googleBirthday: eventStyle("Geburtstag blau"),
            manualOverride: eventStyle("Gedenktag"),
            epd: JSON.parse(document.querySelector('meta[name="paperless:epd-optimize"]').content),
          };
        });
        const shown = mode !== "icons-off";
        const automatic = shown && mode !== "automatic-off";
        const weekView = mode.startsWith("week") || mode.startsWith("rolling-week");
        const field = weekView ? "background" : "border";
        const red = "rgb(255, 0, 0)";
        const gray = "rgb(184, 184, 184)";
        const darkYellow = "rgb(153, 153, 0)";
        assert.equal(result.medical[field] === red, automatic);
        assert.equal(result.manualMedical[field] === red, shown);
        assert.equal(result.headstone[field] === gray, automatic);
        assert.equal(result.manualHeadstone[field] === gray, shown);
        assert.equal(result.allDayHeadstone[field] === gray, automatic);
        assert.equal(result.birthday[field] === darkYellow, automatic);
        assert.equal(result.manualBirthday[field] === darkYellow, shown);
        if (noSource) {
          assert.equal(result.googleEvent.sourceColor, false);
          assert.equal(result.googleEvent[field], red);
          assert.equal(result.googleCalendar[field], gray);
          assert.equal(result.googleBirthday[field], darkYellow);
        } else {
          assert.equal(result.googleEvent.sourceColor, true);
          assert.equal(result.googleEvent[field], "rgb(0, 0, 255)");
          assert.equal(result.googleCalendar.sourceColor, true);
          assert.equal(result.googleCalendar[field], "rgb(0, 255, 0)");
          assert.equal(result.googleBirthday.sourceColor, true);
          assert.equal(result.googleBirthday[field], "rgb(0, 0, 255)");
        }
        assert.equal(result.epd.palette, "spectra6OriginalPalette");
        assert.equal(result.epd.canvasDitherOptions?.ditheringType, "errorDiffusion");
        assert.notEqual(result.manualOverride[field], gray);
        if (weekView && shown) {
          assert.equal(result.manualMedical.foreground, "rgb(0, 0, 0)");
          assert.equal(result.manualHeadstone.foreground, "rgb(0, 0, 0)");
          assert.equal(result.manualHeadstone.titleBackground, "rgb(255, 255, 255)");
          assert.equal(result.manualBirthday.foreground, "rgb(0, 0, 0)");
          assert.equal(result.manualBirthday.titleBackground, "rgb(255, 255, 255)");
        }
        if (mode === "week-no-source") {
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
          await ditherImage(input, dithered, {
            ...suggestion.ditherOptions,
            ...result.epd.canvasDitherOptions,
            palette: spectra6OriginalPalette,
          });
          replaceColors(dithered, device, spectra6OriginalPalette);
          const checkMixture = (rect, first, second) => {
            const x = Math.floor(rect.x + 5);
            const y = Math.floor(rect.y + rect.height * 0.65);
            const w = Math.floor(rect.width - 10);
            const h = Math.floor(rect.height * 0.25);
            assert.ok(w > 0 && h > 0);
            const pixels = device.getContext("2d").getImageData(x, y, w, h).data;
            const counts = [0, 0];
            for (let i = 0; i < pixels.length; i += 4) {
              const color = `${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`;
              if (color === first) counts[0]++;
              if (color === second) counts[1]++;
            }
            assert.ok(counts.every((count) => count >= w * h * 0.1), `Missing color mixture: ${counts}`);
          };
          checkMixture(result.birthday.rect, "0,0,0", "255,255,0");
          checkMixture(result.headstone.rect, "0,0,0", "255,255,255");
        }
        await page.close();
      }
    } finally {
      await browser?.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
