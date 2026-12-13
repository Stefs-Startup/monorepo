/**
 * Deterministic 8-allergen safety firewall across candidate pre-filtering and
 * serialized A2UI v1.0 wire frames (`REQ-PC-12`, `ADR-007`).
 */

import {
  extractEnvelopeComponents,
  extractEnvelopeSurfaceId,
  type A2UiServerEnvelope,
} from "./a2ui.js";
import type { Allergen, DiningVenue, RecipeCandidate } from "./models.js";

export const ALLERGEN_KEYWORDS: Readonly<Record<Allergen, readonly string[]>> = {
  PEANUT: ["peanut butter", "peanuts", "peanut", "satay", "groundnut", "arachis"],
  TREE_NUT: [
    "tree nuts",
    "tree nut",
    "pine nuts",
    "pine nut",
    "macadamia",
    "hazelnuts",
    "hazelnut",
    "pistachios",
    "pistachio",
    "almonds",
    "almond",
    "walnuts",
    "walnut",
    "cashews",
    "cashew",
    "pecans",
    "pecan",
    "pesto",
    "praline",
    "marzipan",
  ],
  DAIRY: [
    "dairy",
    "lactose",
    "parmesan",
    "pecorino",
    "mozzarella",
    "cheddar",
    "yogurt",
    "cheese",
    "butter",
    "cream",
    "milk",
    "ghee",
    "whey",
    "casein",
  ],
  GLUTEN: [
    "gluten",
    "soy sauce",
    "breadcrumbs",
    "sourdough",
    "tonnarelli",
    "spaghetti",
    "linguine",
    "gnocchi",
    "noodles",
    "noodle",
    "brioche",
    "seitan",
    "wheat",
    "flour",
    "pasta",
    "bread",
    "barley",
    "panko",
    "rye",
  ],
  SHELLFISH: [
    "langoustine",
    "shellfish",
    "scallops",
    "scallop",
    "crawfish",
    "lobster",
    "mussels",
    "mussel",
    "oysters",
    "oyster",
    "prawns",
    "prawn",
    "shrimp",
    "clams",
    "clam",
    "crab",
  ],
  EGG: [
    "mayonnaise",
    "carbonara",
    "frittata",
    "omelette",
    "omelet",
    "meringue",
    "brioche",
    "aioli",
    "eggs",
    "egg",
    "mayo",
  ],
  SOY: [
    "soy sauce",
    "soybeans",
    "soybean",
    "edamame",
    "teriyaki",
    "tempeh",
    "tamari",
    "tofu",
    "miso",
    "soy",
  ],
  SESAME: [
    "sesame seeds",
    "sesame seed",
    "sesame oil",
    "gomashio",
    "sesame",
    "tahini",
    "halva",
  ],
};

const PLANT_BUTTER_PREFIXES = new Set([
  "peanut",
  "almond",
  "cashew",
  "sunflower",
  "sunbutter",
  "coconut",
  "cocoa",
  "shea",
  "plant",
  "apple",
  "olive",
]);

const PLANT_CREAM_PREFIXES = new Set(["coconut", "oat", "cashew", "soy"]);
const PLANT_MILK_PREFIXES = new Set(["oat", "coconut", "almond", "soy", "rice", "hemp", "pea"]);
const GLUTEN_FREE_NOODLE_PREFIXES = new Set([
  "rice",
  "glass",
  "cellophane",
  "kelp",
  "konjac",
  "buckwheat",
  "vermicelli",
]);
const GLUTEN_FREE_FLOUR_PREFIXES = new Set([
  "corn",
  "rice",
  "almond",
  "cassava",
  "chickpea",
  "tapioca",
  "coconut",
  "buckwheat",
  "masa",
]);

const PROSE_NEGATION_TOKENS = new Set([
  "no",
  "without",
  "free",
  "avoid",
  "avoiding",
  "avoided",
  "exclude",
  "excluding",
  "excluded",
  "skip",
  "skipping",
  "skipped",
  "block",
  "blocking",
  "blocked",
  "lock",
  "locked",
  "locking",
  "omit",
  "omitting",
  "omitted",
  "allergy",
  "allergies",
  "allergic",
  "intolerant",
  "intolerance",
  "celiac",
  "filtered",
  "filter",
  "out",
  "zero",
  "safe",
  "keeping",
  "keep",
  "leave",
  "leaving",
  "hold",
  "minus",
  "watch",
  "hidden",
  "confirm",
  "don't",
  "never",
  "verify",
  "check",
  "flag",
]);

const POST_NEGATION_TOKENS = new Set([
  "free",
  "blocked",
  "excluded",
  "avoided",
  "filtered",
  "out",
  "allergy",
  "allergies",
  "intolerance",
  "safe",
  "safety",
  "cross",
  "contamination",
  "trap",
  "traps",
  "risk",
  "risks",
]);

const NO_EXCLUSION_FOLLOWERS = new Set(["problem", "worries", "worry", "need", "rush", "fuss"]);

const ITEM_NEGATION_TOKENS = new Set(["without", "no", "free"]);

const PROSE_FIELD_PATHS = new Set([
  "ChefBubble.text",
  "ChefBubble.learnedCaption",
  "ChefBubble.whyThisFits",
  "ChefBubble.insights.title",
  "ChefBubble.insights.body",
  "ChefBubble.insights.bullets",
  "ChoiceDeckCard.subtitle",
  "DiningSpotsCard.subtitle",
  "DiningSpotsCard.spots.whyItFits",
  "DiningSpotsCard.spots.orderThis",
  "CulinaryNoteCard.summary",
  "CulinaryNoteCard.body",
  "CulinaryNoteCard.bullets",
  "QuickReplies.options.label",
  "QuickReplies.options.payload",
  "GraduationOfferCard.title",
  "GraduationOfferCard.reason",
  "EmptyKitchenCard.title",
  "EmptyKitchenCard.body",
]);

export interface AllergenWireViolation {
  readonly surfaceId: string;
  readonly componentId?: string;
  readonly field: string;
  readonly allergen: Allergen;
  readonly matchedKeyword: string;
  readonly excerpt: string;
}

export interface AllergenWireInspection {
  readonly safe: boolean;
  readonly violations: readonly AllergenWireViolation[];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokenizeWords(clause: string): Array<{ word: string; start: number; end: number }> {
  const tokens: Array<{ word: string; start: number; end: number }> = [];
  const regex = /[a-z0-9']+/gi;
  let match: RegExpExecArray | null = regex.exec(clause);
  while (match) {
    tokens.push({
      word: match[0].toLowerCase(),
      start: match.index,
      end: match.index + match[0].length,
    });
    match = regex.exec(clause);
  }
  return tokens;
}

function isKeywordSafelyNegated(
  clauseLower: string,
  matchStart: number,
  matchEnd: number,
  allergen: Allergen,
  keyword: string,
  mode: "prose" | "item",
): boolean {
  const afterImmediate = clauseLower.slice(matchEnd);
  if (/^\s*-\s*free\b/.test(afterImmediate)) {
    return true;
  }

  // Avoid false-flagging "peanut butter" as DAIRY, or "oat milk" / "coconut milk" / "coconut cream" as DAIRY.
  const beforeStr = clauseLower.slice(0, matchStart);
  const prevWords = tokenizeWords(beforeStr).map((t) => t.word);
  const immediatePrev = prevWords[prevWords.length - 1];

  if (allergen === "DAIRY") {
    if (keyword === "butter" && immediatePrev && PLANT_BUTTER_PREFIXES.has(immediatePrev)) {
      return true;
    }
    if (keyword === "milk" && immediatePrev && PLANT_MILK_PREFIXES.has(immediatePrev)) {
      return true;
    }
    if (keyword === "cream" && immediatePrev && PLANT_CREAM_PREFIXES.has(immediatePrev)) {
      return true;
    }
  }

  if (allergen === "GLUTEN") {
    if (
      (keyword === "noodles" || keyword === "noodle") &&
      immediatePrev &&
      GLUTEN_FREE_NOODLE_PREFIXES.has(immediatePrev)
    ) {
      return true;
    }
    if (
      keyword === "flour" &&
      immediatePrev &&
      GLUTEN_FREE_FLOUR_PREFIXES.has(immediatePrev)
    ) {
      return true;
    }
  }

  // "tamari" is gluten-free unless labeled otherwise, and "soy sauce" is handled in GLUTEN/SOY explicitly.
  if (mode === "item") {
    const windowPrev = prevWords.slice(-2);
    if (windowPrev.some((w) => ITEM_NEGATION_TOKENS.has(w))) {
      const noIdx = windowPrev.lastIndexOf("no");
      if (noIdx >= 0) {
        const nextAfterNo = windowPrev[noIdx + 1] ?? keyword;
        if (!NO_EXCLUSION_FOLLOWERS.has(nextAfterNo)) {
          return true;
        }
      } else {
        return true;
      }
    }
    return false;
  }

  // Prose mode: 4-token lookback within the clause + 2-token post-negation allowance
  const windowPrev = prevWords.slice(-4);
  const afterWords = tokenizeWords(afterImmediate).slice(0, 2).map((t) => t.word);

  if (afterWords.some((w) => POST_NEGATION_TOKENS.has(w))) {
    return true;
  }

  for (let i = 0; i < windowPrev.length; i += 1) {
    const token = windowPrev[i]!;
    if (!PROSE_NEGATION_TOKENS.has(token)) continue;
    if (token === "no") {
      const following = windowPrev[i + 1];
      if (following && NO_EXCLUSION_FOLLOWERS.has(following)) {
        continue;
      }
    }
    return true;
  }

  return false;
}

export function findAllergenViolationInText(
  text: string,
  hardAllergens: readonly Allergen[],
  mode: "prose" | "item",
): { allergen: Allergen; matchedKeyword: string; excerpt: string } | null {
  if (!text || hardAllergens.length === 0) {
    return null;
  }

  // Split by clause boundaries so "No problem, try peanut noodles" does not carry "no" across the comma.
  const clauses = text.split(/[.,;!?\n:—–()]+/);
  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;
    const clauseLower = clause.toLowerCase();

    for (const allergen of hardAllergens) {
      const keywords = ALLERGEN_KEYWORDS[allergen];
      for (const kw of keywords) {
        const pattern = new RegExp(`(?<![a-z0-9])${escapeRegex(kw)}(?![a-z0-9])`, "gi");
        let match: RegExpExecArray | null = pattern.exec(clauseLower);
        while (match) {
          const start = match.index;
          const end = start + match[0].length;
          if (!isKeywordSafelyNegated(clauseLower, start, end, allergen, kw, mode)) {
            return {
              allergen,
              matchedKeyword: kw,
              excerpt: clause.slice(0, 120),
            };
          }
          match = pattern.exec(clauseLower);
        }
      }
    }
  }
  return null;
}

function collectStrings(
  value: unknown,
  path: string,
  out: Array<{ field: string; text: string }>,
): void {
  if (typeof value === "string") {
    if (value.trim().length > 0) {
      out.push({ field: path, text: value });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectStrings(value[i], `${path}[${i}]`, out);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      if (
        k === "id" ||
        k === "component" ||
        k === "children" ||
        k === "@path" ||
        k === "moduleId" ||
        k === "action" ||
        k === "actionName" ||
        k === "mode" ||
        k === "noteId" ||
        k === "venueId" ||
        k === "recipeId"
      ) {
        continue;
      }
      collectStrings(v, path ? `${path}.${k}` : k, out);
    }
  }
}

export const AllergenFirewall = {
  filterSafeRecipes(
    recipes: readonly RecipeCandidate[],
    hardAllergens: readonly Allergen[],
  ): RecipeCandidate[] {
    if (hardAllergens.length === 0) {
      return [...recipes];
    }
    const blocked = new Set(hardAllergens);
    return recipes.filter((recipe) => {
      if (recipe.allergens.some((a) => blocked.has(a))) {
        return false;
      }
      const combinedText = [
        recipe.title,
        ...recipe.missingStaples,
        ...recipe.steps.map((s) => `${s.label} ${s.detail}`),
      ].join(". ");
      return findAllergenViolationInText(combinedText, hardAllergens, "item") === null;
    });
  },

  filterSafeVenues(
    venues: readonly DiningVenue[],
    hardAllergens: readonly Allergen[],
    vetoedVenueIds: readonly string[] = [],
  ): DiningVenue[] {
    const vetoed = new Set(vetoedVenueIds);
    const active = venues.filter((v) => !vetoed.has(v.venueId));
    if (hardAllergens.length === 0) {
      return active;
    }
    const blocked = new Set(hardAllergens);
    return active.filter((venue) => {
      if (venue.allergens.some((a) => blocked.has(a))) {
        return false;
      }
      const combinedText = `${venue.name}. ${venue.cuisine}`;
      return findAllergenViolationInText(combinedText, hardAllergens, "item") === null;
    });
  },

  inspectWireFrames(
    frames: readonly A2UiServerEnvelope[],
    hardAllergens: readonly Allergen[],
  ): AllergenWireInspection {
    if (hardAllergens.length === 0) {
      return { safe: true, violations: [] };
    }

    const violations: AllergenWireViolation[] = [];

    for (const frame of frames) {
      const surfaceId = extractEnvelopeSurfaceId(frame);

      for (const comp of extractEnvelopeComponents(frame)) {
        const strings: Array<{ field: string; text: string }> = [];
        collectStrings(comp, comp.component, strings);
        for (const entry of strings) {
          const normalizedField = entry.field.replace(/\[\d+\]/g, "");
          const mode: "prose" | "item" = PROSE_FIELD_PATHS.has(normalizedField)
            ? "prose"
            : "item";
          const hit = findAllergenViolationInText(entry.text, hardAllergens, mode);
          if (hit) {
            violations.push({
              surfaceId,
              componentId: comp.id,
              field: entry.field,
              allergen: hit.allergen,
              matchedKeyword: hit.matchedKeyword,
              excerpt: hit.excerpt,
            });
          }
        }
      }

      if ("createSurface" in frame && frame.createSurface.dataModel) {
        const dmStrings: Array<{ field: string; text: string }> = [];
        collectStrings(frame.createSurface.dataModel, "dataModel", dmStrings);
        for (const entry of dmStrings) {
          if (entry.field.startsWith("dataModel.graduate.")) continue;
          const hit = findAllergenViolationInText(entry.text, hardAllergens, "item");
          if (hit) {
            violations.push({
              surfaceId,
              field: entry.field,
              allergen: hit.allergen,
              matchedKeyword: hit.matchedKeyword,
              excerpt: hit.excerpt,
            });
          }
        }
      }

      if ("updateDataModel" in frame) {
        const dmStrings: Array<{ field: string; text: string }> = [];
        collectStrings(
          frame.updateDataModel.value,
          `updateDataModel:${frame.updateDataModel.path}`,
          dmStrings,
        );
        for (const entry of dmStrings) {
          const hit = findAllergenViolationInText(entry.text, hardAllergens, "item");
          if (hit) {
            violations.push({
              surfaceId,
              field: entry.field,
              allergen: hit.allergen,
              matchedKeyword: hit.matchedKeyword,
              excerpt: hit.excerpt,
            });
          }
        }
      }
    }

    return {
      safe: violations.length === 0,
      violations,
    };
  },
};
