// Creates every Notification Preference category in Knock's catalogue and sets
// the environment's default preference set (everything on except Enrollment).
// Run it before pushing workflows: a workflow can only name categories that
// already exist.
//
//   npx tsx scripts/knock-preferences.ts [environment]   (default: development)
//
// Needs KNOCK_SERVICE_TOKEN in .env. Safe to run again: categories are upserted
// and the default set is replaced as a whole.
import {
  PREFERENCE_DEFAULTS,
  PreferenceCategory,
} from "../app/lib/notifications";

try {
  process.loadEnvFile(".env");
} catch {}

const token = process.env.KNOCK_SERVICE_TOKEN;
if (!token) {
  console.error("KNOCK_SERVICE_TOKEN is missing from the environment.");
  process.exit(1);
}

const environment = process.argv[2] ?? "development";
const API = "https://control.knock.app/v1";

async function call(method: string, path: string, body?: object) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${path}: ${response.status} ${await response.text()}`
    );
  }
  return response.json();
}

for (const category of Object.values(PreferenceCategory)) {
  await call("PUT", `/preference_categories/${category}`);
  console.log(`Category ${category}: ready`);
}

const result = await call("PUT", `/environments/${environment}/defaults`, {
  preference_set: { categories: PREFERENCE_DEFAULTS },
});
console.log(
  `Default preference set for ${environment}:`,
  JSON.stringify(result.preference_set.categories)
);
