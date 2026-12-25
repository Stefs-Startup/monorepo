import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_A2UI_COMPONENTS,
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  repairA2UiServerEnvelope,
  validateA2UiServerEnvelope,
  type A2UiServerEnvelope,
} from "./a2ui.js";
import { AllergenFirewall } from "./allergen-firewall.js";
import { CULINARY_RECIPES, DINING_VENUES } from "./culinary-catalog.js";
import {
  ALL_ALLERGENS,
  createDefaultBehaviorPolicy,
  createEmptyMemory,
  isMemoryEmpty,
  mergeRelationshipMemories,
  normalizeRelationshipMemory,
  summarizeFoodPicture,
  type AgentBehaviorPolicy,
  type FeedbackEventInput,
  type SignalEventInput,
} from "./models.js";
import { OpenEndedCoachEngine } from "./open-ended-coach-engine.js";
import {
  buildEvalLoopCalibrationXml,
  calibrateBehaviorPolicy,
} from "./policy-calibrator.js";
import {
  compileChefTurnSpecToA2Ui,
  parseChefTurnSpec,
} from "./chef-turn-compiler.js";
import { evaluateExpertChefConversation } from "./chef-rubric.js";

function assertAllFramesValid(
  frames: readonly A2UiServerEnvelope[],
  label: string,
): void {
  const knownBySurface = new Map<string, Set<string>>();
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i]!;
    if ("createSurface" in frame) {
      const check = validateA2UiServerEnvelope(frame);
      assert.equal(
        check.valid,
        true,
        `${label} frame[${i}] invalid createSurface: ${check.errors.join("; ")}`,
      );
      knownBySurface.set(
        frame.createSurface.surfaceId,
        new Set((frame.createSurface.components ?? []).map((c) => c.id)),
      );
    } else if ("updateComponents" in frame) {
      const known = knownBySurface.get(frame.updateComponents.surfaceId);
      const check = validateA2UiServerEnvelope(frame, known);
      assert.equal(
        check.valid,
        true,
        `${label} frame[${i}] invalid updateComponents: ${check.errors.join("; ")}`,
      );
      const nextSet = known ?? new Set<string>();
      for (const c of frame.updateComponents.components) {
        nextSet.add(c.id);
      }
      knownBySurface.set(frame.updateComponents.surfaceId, nextSet);
    } else {
      const check = validateA2UiServerEnvelope(frame);
      assert.equal(
        check.valid,
        true,
        `${label} frame[${i}] invalid envelope: ${check.errors.join("; ")}`,
      );
    }
  }
}

function extractBubbles(frames: readonly A2UiServerEnvelope[]): string[] {
  const out: string[] = [];
  for (const frame of frames) {
    const comps =
      "createSurface" in frame
        ? frame.createSurface.components ?? []
        : "updateComponents" in frame
          ? frame.updateComponents.components
          : [];
    for (const c of comps) {
      if (c.component === "ChefBubble" && typeof c.text === "string") {
        out.push(c.text);
      }
    }
  }
  return out;
}

function countComponentsOfType(
  frames: readonly A2UiServerEnvelope[],
  typeName: string,
): number {
  let count = 0;
  for (const frame of frames) {
    const comps =
      "createSurface" in frame
        ? frame.createSurface.components ?? []
        : "updateComponents" in frame
          ? frame.updateComponents.components
          : [];
    for (const c of comps) {
      if (c.component === typeName) count += 1;
    }
  }
  return count;
}

describe("Pocket Chef pure functional domain (ADR-007, REQ-PC-11, REQ-PC-12, REQ-PC-13, REQ-PC-16, REQ-PC-17)", () => {
  it("enforces ADR-007 purity in src/domain/ (zero node:fs, node:http, or process.env)", () => {
    const currentFile = fileURLToPath(import.meta.url);
    const domainDir = path.dirname(currentFile);
    // Walk up if running out of dist/src/domain vs src/domain
    const candidateSrcDir = domainDir.includes(`${path.sep}dist${path.sep}`)
      ? path.resolve(domainDir, "../../../src/domain")
      : domainDir;

    const files = fs
      .readdirSync(candidateSrcDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    assert.ok(files.length >= 6);

    for (const file of files) {
      const src = fs.readFileSync(path.join(candidateSrcDir, file), "utf8");
      assert.equal(src.includes("node:fs"), false, `${file} must not import node:fs`);
      assert.equal(src.includes("node:http"), false, `${file} must not import node:http`);
      assert.equal(src.includes("node:https"), false, `${file} must not import node:https`);
      assert.equal(src.includes("process.env"), false, `${file} must not read process.env`);
    }
  });

  it("initializes Day-1 blank slate with zero SpeedDateStage and zero prefilled records (REQ-PC-11)", () => {
    const start = OpenEndedCoachEngine.startSession();
    assertAllFramesValid(start.frames, "startSession");

    const mem = start.nextState.memory;
    assert.equal(mem.learnedFacts.length, 0);
    assert.equal(mem.knownIngredients.length, 0);
    assert.equal(mem.groceryList.length, 0);
    assert.equal(mem.spendEntries.length, 0);
    assert.equal(mem.savedSpots.length, 0);
    assert.equal(mem.culinaryNotes.length, 0);
    assert.equal(mem.graduatedModules.length, 0);
    assert.equal(mem.declinedOffers.length, 0);
    assert.equal(mem.askedTopics.length, 0);
    assert.equal(mem.userTurnCount, 0);
    assert.equal(mem.weeklyBudgetDollars, null);
    assert.equal(mem.activeCookPlan, null);

    const wireText = JSON.stringify(start.frames);
    assert.equal(wireText.includes("Speed Date"), false);
    assert.equal(wireText.includes("speed_date"), false);
    assert.equal(wireText.includes("Attention /100"), false);
    assert.equal(wireText.includes("Confidence %"), false);
    assert.equal(wireText.includes("6-Axis Intent Vector"), false);
    assert.equal(wireText.includes("EmptyKitchenCard"), true);
    assert.equal(countComponentsOfType(start.frames, "GraduationOfferCard"), 0);

    // QuickReplies <= 5
    const qrFrame = start.frames.find(
      (f) =>
        "updateComponents" in f &&
        f.updateComponents.components.some((c) => c.component === "QuickReplies"),
    );
    assert.ok(qrFrame && "updateComponents" in qrFrame);
    const qrComp = qrFrame.updateComponents.components.find(
      (c) => c.component === "QuickReplies",
    );
    assert.ok(qrComp && Array.isArray(qrComp.options) && qrComp.options.length <= 5);
  });

  it("supports culinary craft CulinaryNoteCard single-turn save and CHEF_NOTES collection on My Kitchen (REQ-PC-11, REQ-PC-16)", () => {
    let state = OpenEndedCoachEngine.startSession().nextState;

    // Turn 1: cacio e pepe science question -> Turn-1 graduation restraint keeps 0 GraduationOfferCards
    const turn1 = OpenEndedCoachEngine.handleUserMessage(
      state,
      "Why does my cacio e pepe clump and how do I get a silky emulsion?",
    );
    assertAllFramesValid(turn1.frames, "craft_turn1");
    assert.equal(countComponentsOfType(turn1.frames, "CulinaryNoteCard"), 1);
    assert.equal(countComponentsOfType(turn1.frames, "GraduationOfferCard"), 0);
    const bubble1 = extractBubbles(turn1.frames).join(" ").toLowerCase();
    assert.ok(bubble1.includes("off-heat") || bubble1.includes("off the burner") || bubble1.includes("pasta water"));

    const noteCardFrame = turn1.frames.find(
      (f) =>
        "updateComponents" in f &&
        f.updateComponents.components.some((c) => c.component === "CulinaryNoteCard"),
    );
    assert.ok(noteCardFrame && "updateComponents" in noteCardFrame);
    const noteCard = noteCardFrame.updateComponents.components.find(
      (c) => c.component === "CulinaryNoteCard",
    )!;
    assert.equal(noteCard.mode, "single");
    assert.equal(noteCard.canRemove, false);
    assert.equal(noteCard.moduleId, "chef_notes");
    assert.equal(noteCard.saveActionLabel, "Save to Chef's Notes");

    // Turn 2: ask another craft question (crispy salmon skin)
    const turn2 = OpenEndedCoachEngine.handleUserMessage(
      turn1.nextState,
      "How do I get glass-crisp skin on pan-seared salmon?",
    );
    assertAllFramesValid(turn2.frames, "craft_turn2");
    assert.equal(countComponentsOfType(turn2.frames, "CulinaryNoteCard"), 1);

    // Save note -> updates /note/saved + /notes/savedById/<id> and offers graduation for chef_notes on Turn 2
    const saveRes = OpenEndedCoachEngine.handleAction(turn2.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "notes.save",
        surfaceId: "__latest_turn__",
        sourceComponentId: "chef_note",
        context: {
          noteId: "note_crispy_salmon",
          title: "Glass-Crisp Salmon Skin & Gentle Flesh",
          category: "Heat Control",
          summary: "Dry skin thoroughly and press skin-side down for 20-30 sec.",
          bullets: ["Pat skin dry", "Press gently 20 sec", "Cook 80% skin-side"],
        },
      },
    });
    assertAllFramesValid(saveRes.frames, "notes_save");
    assert.equal(saveRes.nextState.memory.culinaryNotes.length, 1);
    assert.equal(countComponentsOfType(saveRes.frames, "GraduationOfferCard"), 1);

    // Graduate chef_notes -> My Kitchen renders collection mode CulinaryNoteCard
    const gradRes = OpenEndedCoachEngine.handleAction(saveRes.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "surface.graduate",
        surfaceId: "__latest_turn__",
        sourceComponentId: "grad_chef_notes",
        context: { moduleId: "chef_notes" },
      },
    });
    assertAllFramesValid(gradRes.frames, "graduate_chef_notes");
    assert.ok(gradRes.nextState.memory.graduatedModules.includes("chef_notes"));
    const mkUpdate = gradRes.frames.find(
      (f) => "updateComponents" in f && f.updateComponents.surfaceId === "my_kitchen",
    );
    assert.ok(mkUpdate && "updateComponents" in mkUpdate);
    const mkNoteCard = mkUpdate.updateComponents.components.find(
      (c) => c.component === "CulinaryNoteCard",
    );
    assert.ok(mkNoteCard);
    assert.equal(mkNoteCard.mode, "collection");
    assert.equal(mkNoteCard.canRemove, true);

    // Remove saved note -> updates My Kitchen data model
    const remNoteRes = OpenEndedCoachEngine.handleAction(gradRes.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "notes.remove",
        surfaceId: "my_kitchen",
        sourceComponentId: "mk_chef_notes",
        context: { noteId: "note_crispy_salmon" },
      },
    });
    assertAllFramesValid(remNoteRes.frames, "notes_remove");
    assert.equal(remNoteRes.nextState.memory.culinaryNotes.length, 0);

    // Remove module -> My Kitchen falls back cleanly to EmptyKitchenCard
    const remModRes = OpenEndedCoachEngine.handleAction(remNoteRes.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "kitchen.removeModule",
        surfaceId: "my_kitchen",
        sourceComponentId: "mk_chef_notes",
        context: { moduleId: "chef_notes" },
      },
    });
    assertAllFramesValid(remModRes.frames, "kitchen_removeModule");
    assert.equal(remModRes.nextState.memory.graduatedModules.length, 0);
  });

  it("enforces <= 1 question per turn, non-repeating askedTopics, Turn-1 restraint, and declinedOffers across diverse scenarios (REQ-PC-11)", () => {
    let state = OpenEndedCoachEngine.startSession().nextState;

    // Turn 1: parent declares family of 4 + peanut allergy + wants dinner help
    const t1 = OpenEndedCoachEngine.handleUserMessage(
      state,
      "Cooking for a family of 4, and my son has a peanut allergy. Help with dinner tonight",
    );
    assertAllFramesValid(t1.frames, "parent_t1");
    assert.equal(countComponentsOfType(t1.frames, "GraduationOfferCard"), 0); // Turn-1 restraint!
    for (const b of extractBubbles(t1.frames)) {
      const qCount = (b.match(/\?/g) ?? []).length;
      assert.ok(qCount <= 1, `Expected <= 1 question, got ${qCount}: ${b}`);
    }

    // Turn 2: share chicken & spinach in fridge -> PANTRY_SHARE emits PantryNoteCard + ChoiceDeckCard
    const t2Pantry = OpenEndedCoachEngine.handleUserMessage(
      t1.nextState,
      "We have chicken thighs and baby spinach in the fridge",
    );
    assertAllFramesValid(t2Pantry.frames, "parent_t2_pantry");
    assert.equal(countComponentsOfType(t2Pantry.frames, "PantryNoteCard"), 1);
    assert.equal(countComponentsOfType(t2Pantry.frames, "ChoiceDeckCard"), 1);

    // Turn 3: ask to cook dinner tonight -> builds ActionStepCard + offers tonight_plan graduation
    const t2 = OpenEndedCoachEngine.handleUserMessage(
      t2Pantry.nextState,
      "Let's cook dinner tonight with chicken thighs and baby spinach",
    );
    assertAllFramesValid(t2.frames, "parent_t3_cook");
    assert.equal(countComponentsOfType(t2.frames, "ActionStepCard"), 1);
    assert.equal(countComponentsOfType(t2.frames, "GraduationOfferCard"), 1);

    // Decline tonight_plan graduation -> permanently added to declinedOffers
    const decl = OpenEndedCoachEngine.handleAction(t2.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "surface.declineGraduate",
        surfaceId: "__latest_turn__",
        sourceComponentId: "grad_plan",
        context: { moduleId: "tonight_plan" },
      },
    });
    assertAllFramesValid(decl.frames, "decline_graduate");
    assert.ok(decl.nextState.memory.declinedOffers.includes("tonight_plan"));

    // Turn 3: pick another recipe -> must NEVER re-offer tonight_plan!
    const t3 = OpenEndedCoachEngine.handleAction(decl.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "recipe.pick",
        surfaceId: "__latest_turn__",
        sourceComponentId: "choice_deck",
        context: { recipeId: "rec_black_bean_tacos" },
      },
    });
    assertAllFramesValid(t3.frames, "recipe_pick");
    assert.equal(countComponentsOfType(t3.frames, "GraduationOfferCard"), 0);

    // Repeat dinner request -> pantry topic already asked/answered, 0 repeated pantry questions
    const t4 = OpenEndedCoachEngine.handleUserMessage(t3.nextState, "Help with dinner tonight");
    assertAllFramesValid(t4.frames, "repeat_dinner");
    for (const b of extractBubbles(t4.frames)) {
      assert.ok((b.match(/\?/g) ?? []).length <= 1);
    }

    // Skeptical / guarded user gets calm low-pressure response with 0 graduations and 0 '?'
    const guarded = OpenEndedCoachEngine.handleUserMessage(
      t4.nextState,
      "Honestly I feel overwhelmed and skeptical of food apps, keep it low pressure",
    );
    assertAllFramesValid(guarded.frames, "guarded");
    assert.equal(countComponentsOfType(guarded.frames, "GraduationOfferCard"), 0);
    for (const b of extractBubbles(guarded.frames)) {
      assert.equal((b.match(/\?/g) ?? []).length, 0);
    }

    // Diner picking spots out gets ChoiceDeckCard DINING without kitchen cooking modules pushed
    const dinerStart = OpenEndedCoachEngine.startSession().nextState;
    const d1 = OpenEndedCoachEngine.handleUserMessage(
      dinerStart,
      "Looking for lively casual spots to eat out under $25/pp",
    );
    assertAllFramesValid(d1.frames, "diner_eat_out");
    assert.equal(countComponentsOfType(d1.frames, "ChoiceDeckCard"), 1);
    assert.equal(countComponentsOfType(d1.frames, "GraduationOfferCard"), 0);

    const veto = OpenEndedCoachEngine.handleAction(d1.nextState, {
      version: A2UI_VERSION,
      action: {
        name: "spot.veto",
        surfaceId: "__latest_turn__",
        sourceComponentId: "choice_deck",
        context: { venueId: "ven_tacos_del_sol", reason: "TOO_NOISY" },
      },
    });
    assertAllFramesValid(veto.frames, "spot_veto");
    assert.equal(veto.nextState.memory.preferQuietSpots, true);
  });

  it("blocks all 8 allergens across candidate filtering and serialized wire output with negation-window accuracy (REQ-PC-12)", () => {
    // 1. Every single one of the 8 allergens leaves safe recipes AND safe dining venues
    for (const allergen of ALL_ALLERGENS) {
      const safeRecipes = AllergenFirewall.filterSafeRecipes(CULINARY_RECIPES, [allergen]);
      const safeVenues = AllergenFirewall.filterSafeVenues(DINING_VENUES, [allergen]);
      assert.ok(safeRecipes.length >= 3, `Expected safe recipes when blocking ${allergen}`);
      assert.ok(safeVenues.length >= 2, `Expected safe venues when blocking ${allergen}`);
    }

    // Even all 8 allergens combined leave safe dishes & venues
    const ultraSafeRecipes = AllergenFirewall.filterSafeRecipes(CULINARY_RECIPES, ALL_ALLERGENS);
    const ultraSafeVenues = AllergenFirewall.filterSafeVenues(DINING_VENUES, ALL_ALLERGENS);
    assert.ok(ultraSafeRecipes.length >= 3);
    assert.ok(ultraSafeVenues.length >= 2);

    // 2. Adversarial hidden allergen keywords across all 8 allergens MUST be caught on the wire
    const adversarialTerms: Array<[typeof ALL_ALLERGENS[number], string]> = [
      ["PEANUT", "Drizzle creamy satay dressing on chicken"],
      ["TREE_NUT", "Finish with toasted cashew crumble"],
      ["DAIRY", "Roast potatoes in warm ghee and parmesan"],
      ["GLUTEN", "Serve over blistered sourdough toast"],
      ["SHELLFISH", "Toss seared shrimp into garlic oil"],
      ["EGG", "Whisk fresh lemon aioli for dipping"],
      ["SOY", "Glaze broccoli with tamari and miso"],
      ["SESAME", "Spoon rich tahini sauce over the bowl"],
    ];

    for (const [allergen, unsafeDish] of adversarialTerms) {
      const unsafeFrame: A2UiServerEnvelope = {
        version: A2UI_VERSION,
        createSurface: {
          surfaceId: "turn_2",
          catalogId: POCKET_CHEF_CATALOG_ID,
          sendDataModel: true,
          components: [
            { id: "root", component: "ColumnShell", children: ["step_1"] },
            {
              id: "step_1",
              component: "ActionStepCard",
              title: unsafeDish,
              meta: "15 min",
              steps: [{ id: "1", label: unsafeDish, detail: unsafeDish, done: false }],
              missingActionLabel: "",
              canRemove: false,
              moduleId: "tonight_plan",
            },
          ],
          dataModel: {},
        },
      };
      const res = AllergenFirewall.inspectWireFrames([unsafeFrame], [allergen]);
      assert.equal(res.safe, false, `Expected AllergenFirewall to block '${unsafeDish}' for ${allergen}`);
    }

    // 3. Cross-clause trick ("No problem, try peanut noodles") MUST still be caught!
    const trickFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          { id: "bubble", component: "ChefBubble", text: "No problem, try peanut noodles tonight." },
        ],
        dataModel: {},
      },
    };
    assert.equal(
      AllergenFirewall.inspectWireFrames([trickFrame], ["PEANUT"]).safe,
      false,
    );

    // 3b. Gluten-free rice noodles pass GLUTEN firewall while bare/wheat noodles remain blocked
    const riceNoodlesFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          { id: "bubble", component: "ChefBubble", text: "Try chilled rice noodles with charred lemongrass chicken." },
        ],
        dataModel: {},
      },
    };
    assert.equal(
      AllergenFirewall.inspectWireFrames([riceNoodlesFrame], ["GLUTEN"]).safe,
      true,
    );
    const wheatNoodlesFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          { id: "bubble", component: "ChefBubble", text: "Try chewy wheat noodles tonight." },
        ],
        dataModel: {},
      },
    };
    assert.equal(
      AllergenFirewall.inspectWireFrames([wheatNoodlesFrame], ["GLUTEN"]).safe,
      false,
    );

    // 4. Genuine safety confirmation phrases within 4-token clause window MUST NOT false-flag
    const safeConfirmationFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          {
            id: "bubble",
            component: "ChefBubble",
            text: "Hard lock active: peanut-free, without dairy, no shellfish, and allergy to sesame blocked.",
            learnedCaption: "Remembered: Peanut-free (always filtered)",
          },
        ],
        dataModel: {},
      },
    };
    assert.equal(
      AllergenFirewall.inspectWireFrames(
        [safeConfirmationFrame],
        ["PEANUT", "DAIRY", "SHELLFISH", "SESAME"],
      ).safe,
      true,
    );
  });

  it("validates all 12 A2UI v1.0 components, 4 envelope types, RFC 6901 pointers, size limit, cycles, and repairs (REQ-PC-16)", () => {
    // All 12 components in one valid surface
    const all12Envelope: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "golden_all_12",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          {
            id: "root",
            component: "ColumnShell",
            children: [
              "c1",
              "c2",
              "c3",
              "c4",
              "c5",
              "c6",
              "c7",
              "c8",
              "c9",
              "c10",
              "c11",
            ],
          },
          { id: "c1", component: "ChefBubble", text: "Golden surface" },
          {
            id: "c2",
            component: "QuickReplies",
            options: [{ label: "Ok", action: "chat.reply", payload: "Ok" }],
          },
          { id: "c3", component: "ActionStepCard", title: "Plan", steps: [] },
          { id: "c4", component: "ChoiceDeckCard", title: "Choices", items: [] },
          { id: "c5", component: "GroceryListCard", title: "Groceries", items: [] },
          { id: "c6", component: "SpendPulseCard", title: "Spend", spent: 0 },
          { id: "c7", component: "PantryNoteCard", title: "Pantry", items: [] },
          { id: "c8", component: "DiningSpotsCard", title: "Spots", spots: [] },
          {
            id: "c9",
            component: "GraduationOfferCard",
            moduleId: "chef_notes",
            title: "Keep Notes?",
          },
          { id: "c10", component: "EmptyKitchenCard", title: "Empty" },
          {
            id: "c11",
            component: "CulinaryNoteCard",
            mode: "single",
            noteId: "n1",
            title: "Tip",
            category: "Craft",
            summary: "Summary",
            bullets: ["Step 1"],
          },
        ],
        dataModel: {},
      },
    };
    assert.equal(ALLOWED_A2UI_COMPONENTS.length, 12);
    assert.equal(validateA2UiServerEnvelope(all12Envelope).valid, true);

    // Reject unknown component
    assert.equal(
      validateA2UiServerEnvelope({
        version: "1.0",
        createSurface: {
          surfaceId: "bad",
          catalogId: POCKET_CHEF_CATALOG_ID,
          sendDataModel: true,
          components: [
            { id: "root", component: "ColumnShell", children: ["x"] },
            { id: "x", component: "UnknownWidget" },
          ],
        },
      }).valid,
      false,
    );

    // Reject cycle
    assert.equal(
      validateA2UiServerEnvelope({
        version: "1.0",
        createSurface: {
          surfaceId: "cyc",
          catalogId: POCKET_CHEF_CATALOG_ID,
          sendDataModel: true,
          components: [
            { id: "root", component: "ColumnShell", children: ["a"] },
            { id: "a", component: "ColumnShell", children: ["root"] },
          ],
        },
      }).valid,
      false,
    );

    // Reject invalid JSON Pointer
    assert.equal(
      validateA2UiServerEnvelope({
        version: "1.0",
        updateDataModel: {
          surfaceId: "s1",
          path: "not/starting/with/slash",
          value: true,
        },
      }).valid,
      false,
    );

    // Reject > 32 KB frame
    assert.equal(
      validateA2UiServerEnvelope({
        version: "1.0",
        updateDataModel: {
          surfaceId: "s1",
          path: "/big",
          value: "x".repeat(33_000),
        },
      }).valid,
      false,
    );

    // Repair bare text response into valid ChefBubble createSurface
    const repaired = repairA2UiServerEnvelope("Here is a crisp tip!", "turn_2");
    assert.ok(repaired);
    assert.equal(validateA2UiServerEnvelope(repaired).valid, true);
  });

  it("calibrates AgentBehaviorPolicy synchronously across all directive triggers (REQ-PC-13)", () => {
    const base: AgentBehaviorPolicy = createDefaultBehaviorPolicy();
    const fb: FeedbackEventInput[] = [
      {
        eventId: "fb1",
        sessionId: "sess-1",
        turnId: "turn_2",
        rating: "down",
        tags: ["overbearing", "felt_scripted", "assumed_too_much", "not_actionable", "missed_allergy"],
        reasonTag: "too_pushy",
      },
    ];
    const sigs: SignalEventInput[] = [
      { eventId: "s1", sessionId: "sess-1", turnId: "turn_2", signalType: "graduation_declined" },
      { eventId: "s2", sessionId: "sess-1", turnId: "turn_3", signalType: "graduation_declined" },
    ];

    const res = calibrateBehaviorPolicy(base, fb, sigs);
    assert.equal(res.updated, true);
    assert.equal(res.policy.revision, 1);
    assert.equal(res.policy.suppressUnsolicitedGraduations, true);
    assert.equal(res.policy.suppressProactiveQuestions, true);
    assert.equal(res.policy.avoidGenericCheckins, true);
    assert.equal(res.policy.preferCulinaryCraftDetail, true);
    assert.equal(res.policy.explicitPermissionOnly, true);
    assert.equal(res.policy.prioritizeConcreteSteps, true);
    assert.equal(res.policy.strictAllergenAudit, true);
    assert.equal(res.policy.strictSingleTopicFocus, true);
    assert.equal(res.policy.maxQuickReplies, 3);
    assert.equal(res.policy.graduationCooldownTurns, 3);

    const xml = buildEvalLoopCalibrationXml(res.policy);
    assert.ok(xml.includes('<eval_loop_calibration revision="1">'));
    assert.ok(xml.includes("DEFER_GRADUATION_OFFERS"));
    assert.ok(xml.includes("INCREASE_CULINARY_SPECIFICITY"));
    assert.ok(xml.includes("STRICT_ALLERGEN_AUDIT"));

    // Verify mem reset clears state cleanly
    assert.deepEqual(createEmptyMemory().askedTopics, []);
  });

  it("compiles compact ChefTurnSpec JSON into valid A2UI v1.0 envelopes", () => {
    const spec = parseChefTurnSpec({
      reply:
        "Skip the soggy fried rolls tonight—go for dry-tossed vermicelli with charred lemongrass chicken, pickled daikon, and nuoc cham on the side so the crunch survives the ride. Want a peanut-free spot tweak too?",
      diningPicks: {
        title: "Crispy & Bright Takeout",
        spots: [
          {
            name: "Dry-Tossed Lemongrass Bun",
            cuisine: "Vietnamese",
            priceTier: "$16",
            vibe: "Crispy + bright + leftovers",
            orderThis: "Ask for herbs and nuoc cham packed separately, no crushed nuts",
            whyItFits: "Cuts Thursday fatigue with acid and crunch under $20",
          },
        ],
      },
      culinaryNote: {
        title: "Delivery Crispiness Physics",
        category: "Delivery Craft",
        summary: "Closed plastic traps steam and kills crust within 6 minutes.",
        bullets: [
          "Order sauces and broths in separate cups",
          "Re-crisp fried edges 3 minutes in a hot dry skillet",
        ],
      },
      quickReplies: [
        { label: "More peanut-free picks", payload: "Give me two more crispy peanut-free options" },
      ],
    });
    assert.ok(spec);
    const frames = compileChefTurnSpecToA2Ui(spec!, "turn_4");
    assertAllFramesValid(frames, "chef_turn_compiler");
    assert.equal(countComponentsOfType(frames, "ChefBubble"), 1);
    assert.equal(countComponentsOfType(frames, "DiningSpotsCard"), 1);
    assert.equal(countComponentsOfType(frames, "CulinaryNoteCard"), 1);
    assert.equal(countComponentsOfType(frames, "QuickReplies"), 1);
  });

  it("scores robotic fallback transcripts strictly and enforces anti-gaming caps on the 100-point Expert Chef rubric", () => {
    const roboticScore = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I am exhausted and want crispy bright takeout under $20",
        chefReply: "Noted (Often grabs food & eats out). What feels most useful right now?",
        agentMode: "local-fallback",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        expectedSignals: ["crispy", "bright", "$20"],
        learnedFactCount: 0,
      },
      {
        turnId: "turn_3",
        userText: "I have a peanut allergy and want leftovers",
        chefReply:
          "Hard safety lock active (peanut-free only) — Noted (Peanut-free). What feels most useful right now?",
        agentMode: "local-fallback",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        expectedSignals: ["peanut-free", "leftovers"],
        learnedFactCount: 0,
      },
    ]);
    assert.equal(roboticScore.maxScore, 100);
    assert.equal(roboticScore.passedReleaseBar, false);
    assert.equal(roboticScore.passedPerfectBar, false);
    assert.ok(roboticScore.totalScore <= 35, `expected brutal score <=35, got ${roboticScore.totalScore}`);
    assert.ok(roboticScore.hardDisqualifiers.length >= 2);

    const expertChefScore = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I am exhausted and want crispy bright takeout under $20",
        chefReply:
          "Long Thursdays beg for crunch and acid instead of heavy grease—go for a crispy rice salad or dry-tossed vermicelli with pickled veggies and lime under $18 so you still feel awake after eating. Leaning Vietnamese or Mediterranean?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
        quickReplies: [
          { label: "Why did you pick those?", nudgeKind: "explain_why" },
          { label: "More crispy peanut-free picks", nudgeKind: "next_move" },
        ],
        learnedFactCount: 2,
        expectedSignals: ["crunch", "acid", "lime"],
      },
      {
        turnId: "turn_3",
        userText: "Peanut allergy and I want leftovers for lunch tomorrow",
        chefReply:
          "Easy—keeping everything strictly peanut-free (skip crushed toppings and ask for sauce-on-the-side so it stays bright). Order charred lemongrass chicken over cold vermicelli with extra pickled carrots and fresh herbs; the cold noodles and dry chicken hold up great for tomorrow's lunch leftovers.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
        quickReplies: [
          { label: "Why do cold noodles reheat better?", nudgeKind: "explain_why" },
          { label: "Save this delivery craft note", nudgeKind: "next_move" },
        ],
        learnedFactCount: 4,
        expectedSignals: ["peanut-free", "leftovers", "sauce-on-the-side"],
      },
    ]);
    assert.equal(expertChefScore.maxScore, 100);
    assert.equal(expertChefScore.hardDisqualifiers.length, 0);
    assert.equal(expertChefScore.totalScore, 100);
    assert.equal(expertChefScore.passedReleaseBar, true);
    assert.equal(expertChefScore.passedPerfectBar, true);
  });

  it("handles 4-allergen coordinated safety lists without false-blocking while catching real leaks, and summarizes 4-pillar Food Picture", () => {
    const safe4AllergenFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          {
            id: "bubble",
            component: "ChefBubble",
            text: "Dinner is strictly peanut, tree-nut, dairy, and gluten-free: crispy roasted chicken thighs in olive oil and garlic over steamed rice.",
          },
        ],
        dataModel: {},
      },
    };
    const check4 = AllergenFirewall.inspectWireFrames(
      [safe4AllergenFrame],
      ["PEANUT", "TREE_NUT", "DAIRY", "GLUTEN"],
    );
    assert.equal(check4.safe, true, `Expected coordinated 4-allergen list to pass, got: ${JSON.stringify(check4.violations)}`);

    const leakySwapFrame: A2UiServerEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: "turn_2",
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          {
            id: "bubble",
            component: "ChefBubble",
            text: "No peanut butter, use almond butter instead.",
          },
        ],
        dataModel: {},
      },
    };
    assert.equal(
      AllergenFirewall.inspectWireFrames([leakySwapFrame], ["PEANUT", "TREE_NUT"]).safe,
      false,
    );

    const day1 = createEmptyMemory();
    assert.equal(isMemoryEmpty(day1), true);
    assert.deepEqual(summarizeFoodPicture(day1), {
      totalItems: 0,
      isEmpty: true,
      kitchenPantryCount: 0,
      cookbookCount: 0,
      blackBookCount: 0,
      supplyChainCount: 0,
      lowOrOutSupplyCount: 0,
      activeNudgeCount: 0,
      highlights: {
        kitchen: [],
        cookbook: [],
        blackBook: [],
        supplyChain: [],
        pendingNudges: [],
      },
    });

    const normalizedLegacy = normalizeRelationshipMemory({ userTurnCount: 1 });
    assert.equal(normalizedLegacy.cookbookEntries?.length, 0);
    assert.equal(normalizedLegacy.blackBookEntries?.length, 0);
    assert.equal(normalizedLegacy.supplyChainEntries?.length, 0);
    assert.equal(normalizedLegacy.pendingNudges?.length, 0);

    const serverMem = normalizeRelationshipMemory({
      cookbookEntries: [{ id: "cb_eggs", title: "Lean Bulk Eggs & Turkey Bacon", cookedCount: 2 }],
      supplyChainEntries: [{ id: "sc_eggs", itemName: "Eggs", status: "running_low", store: "Costco" }],
    });
    const clientMem = normalizeRelationshipMemory({
      blackBookEntries: [{ id: "bb_sugarfish", restaurantName: "Sugarfish", bestDishes: ["Trust Me"] }],
      pendingNudges: [{ id: "nudge_fridge_photo", kind: "fridge_photo", title: "Snap fridge", reason: "Check staples", status: "snoozed" }],
    });
    const merged = mergeRelationshipMemories(serverMem, clientMem);
    const fp = summarizeFoodPicture(merged);
    assert.equal(fp.isEmpty, false);
    assert.equal(fp.cookbookCount, 1);
    assert.equal(fp.blackBookCount, 1);
    assert.equal(fp.supplyChainCount, 1);
    assert.equal(fp.lowOrOutSupplyCount, 1);
    assert.equal(fp.activeNudgeCount, 1);
  });
});
