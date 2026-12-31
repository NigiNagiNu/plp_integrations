import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import handler from "../applications/waste-collection-schedule/api/data.js";

function futureDate(days) {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("next collection per waste type uses its own configurable search horizon", async () => {
  const query = {
    timeZone: "UTC",
    sourceMode: "manual",
    recurringRules: "",
    daysAhead: "10",
    limit: "1",
    manualDates: [
      `${futureDate(200)} | Schadstofftonne`,
      `${futureDate(120)} | Glass`,
      `${futureDate(2)} | paper`,
      `${futureDate(3)} | Restmülltonne`,
      `${futureDate(366)} | Organic`,
      `${futureDate(1)} | Paper`,
      `${futureDate(210)} | Recycling waste`,
    ].join("\n"),
  };
  const data = await handler({ query });
  assert.equal(data.groups.length, 1);
  assert.equal(data.groups[0].date, futureDate(1));
  assert.deepEqual(
    data.nextByType.map(({ type, date, category }) => ({ type, date, category })),
    [
      { type: "Paper", date: futureDate(1), category: "paper" },
      { type: "Restmülltonne", date: futureDate(3), category: "residual" },
      { type: "Glass", date: futureDate(120), category: "glass" },
      { type: "Schadstofftonne", date: futureDate(200), category: "hazard" },
      { type: "Recycling waste", date: futureDate(210), category: "recycling" },
    ],
  );
  const short = await handler({ query: { ...query, typeDaysAhead: "30" } });
  assert.deepEqual(short.nextByType.map((item) => item.type), ["Paper", "Restmülltonne"]);
  assert.deepEqual(short.groups, data.groups);
  const excluded = await handler({ query: { ...query, excludeTypes: "glass" } });
  assert.ok(!excluded.nextByType.some((item) => item.type === "Glass"));
});

test("recurring iCal collections use the per-type horizon and honor exclusions", async () => {
  const date = (days) => futureDate(days).replaceAll("-", "");
  const calendar = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    `DTSTART;VALUE=DATE:${date(120)}`,
    "SUMMARY:Paper",
    "RRULE:FREQ=WEEKLY;INTERVAL=2",
    `EXDATE;VALUE=DATE:${date(120)}`,
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;VALUE=DATE:${date(200)}`,
    "SUMMARY:Problemmüllsammlung",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/calendar" });
    response.end(calendar);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const query = {
      timeZone: "UTC",
      sourceMode: "ics",
      icsUrl: `http://127.0.0.1:${server.address().port}/calendar.ics`,
      daysAhead: "10",
      typeDaysAhead: "365",
    };
    const data = await handler({ query });
    assert.deepEqual(data.groups, []);
    assert.equal(data.nextByType.length, 2);
    assert.equal(data.nextByType[0].date, futureDate(134));
    assert.equal(data.nextByType[1].type, "Problemmüllsammlung");
    assert.equal(data.nextByType[1].category, "problem");
    const short = await handler({ query: { ...query, typeDaysAhead: "130" } });
    assert.deepEqual(short.nextByType, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
