process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = "demo-migrate";
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
initializeApp({ projectId: "demo-migrate" });
(async () => {
  const db = getFirestore();
  await db.collection("t").doc("x").set({ a: 1 });
  const s = await db.collection("t").doc("x").get();
  console.log("OK", JSON.stringify(s.data()));
  process.exit(0);
})().catch(e => { console.error("ERR", e.message); process.exit(1); });
