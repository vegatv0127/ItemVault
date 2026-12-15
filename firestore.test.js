const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_user_123";
const BOB_UID = "bob_user_456";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

function buildValidPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    itemCode: "SKU-4092-A",
    label: "Brass Valve Assembly",
    category: "Parts",
    notes: "Shelf B, bin 4",
    imageBase64: "dGVzdGltYWdl",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildValidStoreProfile(uid, slug = "acme-hardware", name = "Acme Hardware", overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    ownerId: uid,
    storeSlug: slug,
    storeName: name,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildValidStoreItem(overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    itemCode: "SKU-4092-A",
    label: "Brass Valve Assembly",
    category: "Parts",
    notes: "Shelf B, bin 4",
    imageBase64: "dGVzdGltYWdl",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("Unauthenticated user cannot read, list, create, or delete private user items", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("items").get()
  );
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("items")
      .doc("item_1")
      .set(buildValidPayload(ALICE_UID))
  );
});

test("Owner can list empty collection, create, get, update, and delete valid private items", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const itemsRef = aliceDb.collection("users").doc(ALICE_UID).collection("items");

  await assertSucceeds(itemsRef.get());

  const created = new Date(Date.now() - 10000);
  await assertSucceeds(
    itemsRef.doc("item_1").set(
      buildValidPayload(ALICE_UID, {
        createdAt: created,
        updatedAt: created,
      })
    )
  );

  await assertSucceeds(itemsRef.doc("item_1").get());
  await assertSucceeds(itemsRef.get());

  await assertSucceeds(
    itemsRef.doc("item_1").update({
      itemCode: "SKU-4092-B",
      label: "Updated Brass Valve",
      category: "Tools",
      notes: "Moved to bin 2",
      imageBase64: "dXBkYXRlZGltYWdl",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertSucceeds(itemsRef.doc("item_1").delete());
});

test("Cross-user isolation: Bob cannot read, list, create, update, or delete Alice's private items", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .collection("users")
      .doc(ALICE_UID)
      .collection("items")
      .doc("alice_item")
      .set(buildValidPayload(ALICE_UID));
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const aliceItems = bobDb.collection("users").doc(ALICE_UID).collection("items");

  await assertFails(aliceItems.get());
  await assertFails(aliceItems.doc("alice_item").get());
  await assertFails(
    aliceItems.doc("bob_inject").set(buildValidPayload(BOB_UID))
  );
  await assertFails(
    aliceItems.doc("alice_item").update({
      itemCode: "HIJACKED",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(aliceItems.doc("alice_item").delete());
});

test("Rejects shadow fields, @DocumentId id field, invalid categories, and tampered timestamps", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const itemsRef = aliceDb.collection("users").doc(ALICE_UID).collection("items");

  await assertFails(
    itemsRef.doc("item_bad_id").set({
      id: "item_bad_id",
      ...buildValidPayload(ALICE_UID),
    })
  );

  await assertFails(
    itemsRef.doc("item_blank").set(buildValidPayload(ALICE_UID, { itemCode: "" }))
  );

  await assertFails(
    itemsRef
      .doc("item_bad_cat")
      .set(buildValidPayload(ALICE_UID, { category: "InvalidCategory" }))
  );

  await assertFails(
    itemsRef.doc("item_future").set(
      buildValidPayload(ALICE_UID, {
        createdAt: new Date(Date.now() + 60000),
        updatedAt: new Date(Date.now() + 60000),
      })
    )
  );

  await assertSucceeds(
    itemsRef.doc("item_valid").set(buildValidPayload(ALICE_UID))
  );
  await assertFails(
    itemsRef.doc("item_valid").update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    itemsRef.doc("item_valid").update({
      isVerified: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("Public store lookup: unauthenticated viewers can read store and its items by exact store name, but cannot list all stores or write", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const storeRef = aliceDb.collection("stores").doc("acme-hardware");

  // Owner creates store profile and publishes item
  await assertSucceeds(storeRef.set(buildValidStoreProfile(ALICE_UID)));
  await assertSucceeds(
    aliceDb.collection("stores").where("ownerId", "==", ALICE_UID).get()
  );
  await assertSucceeds(storeRef.collection("items").doc("item_1").set(buildValidStoreItem()));

  // Unauthenticated viewer can get the specific store and list its items
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(unauthDb.collection("stores").doc("acme-hardware").get());
  await assertSucceeds(
    unauthDb.collection("stores").doc("acme-hardware").collection("items").get()
  );

  // Unauthenticated viewer CANNOT list all stores (prevents store scraping)
  await assertFails(unauthDb.collection("stores").get());

  // Unauthenticated viewer CANNOT create, update, or delete store or items
  await assertFails(
    unauthDb.collection("stores").doc("other-store").set(buildValidStoreProfile(ALICE_UID, "other-store", "Other"))
  );
  await assertFails(
    unauthDb
      .collection("stores")
      .doc("acme-hardware")
      .collection("items")
      .doc("item_2")
      .set(buildValidStoreItem())
  );
  await assertFails(
    unauthDb.collection("stores").doc("acme-hardware").collection("items").doc("item_1").delete()
  );

  // Another signed-in user (Bob) CANNOT overwrite Alice's store or publish/delete items in Alice's store
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bobDb.collection("stores").where("ownerId", "==", ALICE_UID).get());
  await assertFails(
    bobDb
      .collection("stores")
      .doc("acme-hardware")
      .update({ storeName: "Hijacked Store", updatedAt: new Date(Date.now() - 1000) })
  );
  await assertFails(
    bobDb
      .collection("stores")
      .doc("acme-hardware")
      .collection("items")
      .doc("bob_item")
      .set(buildValidStoreItem())
  );
  await assertFails(
    bobDb
      .collection("stores")
      .doc("acme-hardware")
      .collection("items")
      .doc("item_1")
      .delete()
  );
});
