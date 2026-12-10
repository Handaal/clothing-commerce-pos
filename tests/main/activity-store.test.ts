import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ActivityStore } from "../../src/main/activity/store";
import { LocalDatabase } from "../../src/main/offline/database";
import type { ActivityEventInput, ActivitySeverity } from "../../src/shared/activity";

const directories: string[] = [];
const databases: LocalDatabase[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function store(): ActivityStore {
  const directory = mkdtempSync(path.join(os.tmpdir(), "commerce-pos-activity-test-"));
  directories.push(directory);
  const database = new LocalDatabase(path.join(directory, "ledger.sqlite3"));
  databases.push(database);
  return new ActivityStore(database.connection);
}

function event(occurredAt: string, severity: ActivitySeverity = "info"): ActivityEventInput {
  return {
    occurredAt,
    actorId: null,
    actorName: "Owner",
    tenantId: null,
    section: "activity",
    category: "interaction",
    action: "click",
    description: "Clicked button",
    severity,
    details: null,
  };
}

describe("activity store summary", () => {
  it("counts every event in range, not just the capped list", () => {
    const activity = store();
    for (let index = 0; index < 600; index += 1) {
      activity.append(event(new Date(Date.UTC(2026, 11, 9, 10, 0, index)).toISOString()));
    }
    activity.append(event("2026-12-09T11:00:00.000Z", "warning"));
    activity.append(event("2026-12-09T11:00:01.000Z", "alert"));
    const query = { from: "2026-12-09T00:00:00.000Z", to: "2026-12-09T23:59:59.999Z" };

    expect(activity.list(query)).toHaveLength(500);
    expect(activity.summarize(query)).toEqual({ total: 602, warnings: 1, alerts: 1 });
  });

  it("increments as new events are appended and respects the range and filters", () => {
    const activity = store();
    const query = { from: "2026-12-09T00:00:00.000Z", to: "2026-12-09T23:59:59.999Z" };
    expect(activity.summarize(query)).toEqual({ total: 0, warnings: 0, alerts: 0 });

    activity.append(event("2026-12-09T08:00:00.000Z"));
    expect(activity.summarize(query).total).toBe(1);
    activity.append(event("2026-12-09T09:00:00.000Z", "warning"));
    expect(activity.summarize(query)).toEqual({ total: 2, warnings: 1, alerts: 0 });

    activity.append(event("2026-12-10T00:00:00.000Z"));
    expect(activity.summarize(query).total).toBe(2);
    expect(activity.summarize({ ...query, severity: "warning" }).total).toBe(1);
  });
});
