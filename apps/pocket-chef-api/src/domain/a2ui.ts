/**
 * Strict A2UI v1.0 protocol types, RFC 6901 JSON Pointer helpers, wire validation,
 * and deterministic single-pass repair (`REQ-PC-10`, `REQ-PC-16`, `ADR-007`).
 */

export const A2UI_VERSION = "1.0" as const;
export const POCKET_CHEF_CATALOG_ID = "pocketchef/relationship-ui/v1" as const;
export const MY_KITCHEN_SURFACE_ID = "my_kitchen" as const;
export const LATEST_TURN_SURFACE = "__latest_turn__" as const;
export const MAX_SSE_FRAME_BYTES = 32768;
export const MAX_FRAMES_PER_TURN = 16;

export const ALLOWED_A2UI_COMPONENTS = [
  "ColumnShell",
  "ChefBubble",
  "QuickReplies",
  "ActionStepCard",
  "ChoiceDeckCard",
  "GroceryListCard",
  "SpendPulseCard",
  "PantryNoteCard",
  "DiningSpotsCard",
  "GraduationOfferCard",
  "EmptyKitchenCard",
  "CulinaryNoteCard",
] as const;

export type AllowedA2UiComponent = (typeof ALLOWED_A2UI_COMPONENTS)[number];

const ALLOWED_COMPONENT_SET: ReadonlySet<string> = new Set(ALLOWED_A2UI_COMPONENTS);

export const ALLOWED_CLIENT_ACTIONS = [
  "chat.reply",
  "plan.toggleStep",
  "groceries.toggle",
  "groceries.addMissing",
  "groceries.clearChecked",
  "pantry.toggleUsed",
  "recipe.start",
  "recipe.pick",
  "cook.moreIdeas",
  "cook.withPantry",
  "cook.quickBudgetMeal",
  "spot.pick",
  "spot.veto",
  "spot.logSpend",
  "notes.save",
  "notes.remove",
  "surface.graduate",
  "surface.declineGraduate",
  "kitchen.removeModule",
  "nav.openChef",
] as const;

export interface A2UiComponentWireDef {
  readonly id: string;
  readonly component: string;
  readonly children?: readonly string[];
  readonly [prop: string]: unknown;
}

export interface CreateSurfaceEnvelope {
  readonly version: typeof A2UI_VERSION;
  readonly createSurface: {
    readonly surfaceId: string;
    readonly catalogId: string;
    readonly sendDataModel: boolean;
    readonly components?: readonly A2UiComponentWireDef[];
    readonly dataModel?: Record<string, unknown>;
  };
}

export interface UpdateComponentsEnvelope {
  readonly version: typeof A2UI_VERSION;
  readonly updateComponents: {
    readonly surfaceId: string;
    readonly components: readonly A2UiComponentWireDef[];
  };
}

export interface UpdateDataModelEnvelope {
  readonly version: typeof A2UI_VERSION;
  readonly updateDataModel: {
    readonly surfaceId: string;
    readonly path: string;
    readonly value: unknown;
  };
}

export interface DeleteSurfaceEnvelope {
  readonly version: typeof A2UI_VERSION;
  readonly deleteSurface: {
    readonly surfaceId: string;
  };
}

export type A2UiServerEnvelope =
  | CreateSurfaceEnvelope
  | UpdateComponentsEnvelope
  | UpdateDataModelEnvelope
  | DeleteSurfaceEnvelope;

export interface A2UiClientActionEnvelope {
  readonly version: string;
  readonly action: {
    readonly name: string;
    readonly surfaceId: string;
    readonly sourceComponentId: string;
    readonly context: Record<string, unknown>;
  };
}

export interface A2UiValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly byteLength: number;
}

const MESSAGE_KEYS = [
  "createSurface",
  "updateComponents",
  "updateDataModel",
  "deleteSurface",
] as const;

const MESSAGE_KEY_SET: ReadonlySet<string> = new Set(MESSAGE_KEYS);
const utf8Encoder = new TextEncoder();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

export function isValidJsonPointer(pointer: string): boolean {
  if (pointer === "" || pointer === "/") {
    return true;
  }
  if (!pointer.startsWith("/")) {
    return false;
  }
  for (let i = 1; i < pointer.length; i += 1) {
    if (pointer[i] === "~") {
      const next = pointer[i + 1];
      if (next !== "0" && next !== "1") {
        return false;
      }
      i += 1;
    }
  }
  return true;
}

export function resolveJsonPointer(
  root: Readonly<Record<string, unknown>>,
  pointer: string,
): unknown {
  if (!isValidJsonPointer(pointer)) {
    return undefined;
  }
  if (pointer === "" || pointer === "/") {
    return root;
  }
  const tokens = pointer
    .slice(1)
    .split("/")
    .map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const token of tokens) {
    if (Array.isArray(current)) {
      const idx = Number.parseInt(token, 10);
      if (!Number.isInteger(idx) || String(idx) !== token || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      current = current[token];
    } else {
      return undefined;
    }
  }
  return current;
}

function validateComponentList(
  components: unknown,
  options: {
    requireRoot: boolean;
    knownIds?: ReadonlySet<string>;
  },
): string[] {
  const errors: string[] = [];
  if (!Array.isArray(components)) {
    return ["components must be an array"];
  }
  if (options.requireRoot && components.length === 0) {
    return ["components must not be empty when validating surface tree"];
  }

  const byId = new Map<string, A2UiComponentWireDef>();
  for (let i = 0; i < components.length; i += 1) {
    const raw = components[i];
    if (!isPlainObject(raw)) {
      errors.push(`components[${i}] must be an object`);
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const component = typeof raw.component === "string" ? raw.component.trim() : "";
    if (!id) {
      errors.push(`components[${i}] missing non-empty id`);
      continue;
    }
    if (!component || !ALLOWED_COMPONENT_SET.has(component)) {
      errors.push(`component '${id}' uses disallowed component type '${component || "(empty)"}'`);
    }
    if (byId.has(id)) {
      errors.push(`duplicate component id '${id}'`);
    }
    if (raw.children !== undefined && raw.children !== null) {
      if (!Array.isArray(raw.children) || raw.children.some((c) => typeof c !== "string" || c.trim().length === 0)) {
        errors.push(`component '${id}' has invalid children array`);
      }
    }
    byId.set(id, raw as A2UiComponentWireDef);
  }

  const combinedIds = new Set<string>(options.knownIds ?? []);
  for (const id of byId.keys()) {
    combinedIds.add(id);
  }

  const checkDangling = options.requireRoot || Boolean(options.knownIds);
  if (checkDangling) {
    for (const [id, comp] of byId.entries()) {
      const children = Array.isArray(comp.children) ? comp.children : [];
      for (const childId of children) {
        if (!combinedIds.has(childId)) {
          errors.push(`component '${id}' references missing child '${childId}'`);
        }
      }
    }
  }

  // Cycle detection across declared edges in this batch
  const visitState = new Map<string, 1 | 2>(); // 1 = visiting, 2 = visited
  const dfsCycle = (nodeId: string): void => {
    const state = visitState.get(nodeId);
    if (state === 1) {
      errors.push(`cycle detected involving component '${nodeId}'`);
      return;
    }
    if (state === 2) {
      return;
    }
    visitState.set(nodeId, 1);
    const comp = byId.get(nodeId);
    if (comp && Array.isArray(comp.children)) {
      for (const childId of comp.children) {
        if (typeof childId === "string" && byId.has(childId)) {
          dfsCycle(childId);
        } else if (childId === nodeId) {
          errors.push(`self-cycle detected on component '${nodeId}'`);
        }
      }
    }
    visitState.set(nodeId, 2);
  };

  for (const id of byId.keys()) {
    if (!visitState.has(id)) {
      dfsCycle(id);
    }
  }

  if (options.requireRoot) {
    if (!byId.has("root")) {
      errors.push(`component tree must define 'root'`);
    } else {
      const reachable = new Set<string>();
      const queue: string[] = ["root"];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (reachable.has(curr)) continue;
        reachable.add(curr);
        const comp = byId.get(curr);
        if (comp && Array.isArray(comp.children)) {
          for (const childId of comp.children) {
            if (typeof childId === "string" && byId.has(childId) && !reachable.has(childId)) {
              queue.push(childId);
            }
          }
        }
      }
      for (const id of byId.keys()) {
        if (!reachable.has(id)) {
          errors.push(`component '${id}' is unreachable from 'root'`);
        }
      }
    }
  }

  return errors;
}

export function validateA2UiServerEnvelope(
  envelope: unknown,
  knownSurfaceComponentIds?: ReadonlySet<string>,
): A2UiValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(envelope)) {
    return {
      valid: false,
      errors: ["envelope must be a JSON object"],
      byteLength: utf8ByteLength(JSON.stringify(envelope) ?? ""),
    };
  }

  const serialized = JSON.stringify(envelope);
  const byteLength = utf8ByteLength(serialized);
  if (byteLength > MAX_SSE_FRAME_BYTES) {
    errors.push(`frame size ${byteLength} bytes exceeds ${MAX_SSE_FRAME_BYTES} byte limit`);
  }

  if (envelope.version !== A2UI_VERSION) {
    errors.push(`invalid version '${String(envelope.version)}'; expected '${A2UI_VERSION}'`);
  }

  const otherKeys = Object.keys(envelope).filter((k) => k !== "version");
  if (otherKeys.length !== 1 || !MESSAGE_KEY_SET.has(otherKeys[0]!)) {
    errors.push(
      `envelope must contain exactly one A2UI message key (${MESSAGE_KEYS.join("|")}); found [${otherKeys.join(", ")}]`,
    );
    return { valid: false, errors, byteLength };
  }

  const key = otherKeys[0]!;
  const body = envelope[key];
  if (!isPlainObject(body)) {
    errors.push(`${key} payload must be a JSON object`);
    return { valid: false, errors, byteLength };
  }

  const surfaceId = typeof body.surfaceId === "string" ? body.surfaceId.trim() : "";
  if (!surfaceId) {
    errors.push(`${key} missing non-empty surfaceId`);
  }

  if (key === "createSurface") {
    const catalogId = typeof body.catalogId === "string" ? body.catalogId.trim() : "";
    if (catalogId !== POCKET_CHEF_CATALOG_ID) {
      errors.push(`createSurface catalogId must be '${POCKET_CHEF_CATALOG_ID}'`);
    }
    if (body.dataModel !== undefined && body.dataModel !== null && !isPlainObject(body.dataModel)) {
      errors.push("createSurface dataModel must be an object");
    }
    if (body.components !== undefined) {
      if (!Array.isArray(body.components)) {
        errors.push("createSurface components must be an array");
      } else if (body.components.length > 0) {
        errors.push(...validateComponentList(body.components, { requireRoot: true }));
      }
    }
  } else if (key === "updateComponents") {
    const comps = body.components;
    if (!Array.isArray(comps) || comps.length === 0) {
      errors.push("updateComponents must include a non-empty components array");
    } else {
      const hasRoot = comps.some(
        (c) => isPlainObject(c) && c.id === "root",
      );
      errors.push(
        ...validateComponentList(comps, {
          requireRoot: hasRoot && !knownSurfaceComponentIds && !comps.some(
            (c) => isPlainObject(c) && Array.isArray(c.children) && c.children.some((child) => typeof child === "string" && !comps.some((x) => isPlainObject(x) && x.id === child)),
          ),
          knownIds: knownSurfaceComponentIds,
        }),
      );
    }
  } else if (key === "updateDataModel") {
    const pointer = typeof body.path === "string" ? body.path : "";
    if (typeof body.path !== "string" || !isValidJsonPointer(pointer)) {
      errors.push(`updateDataModel has invalid RFC 6901 JSON Pointer '${String(body.path)}'`);
    }
    if (!("value" in body) || body.value === undefined) {
      errors.push("updateDataModel missing value");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    byteLength,
  };
}

function repairComponentsArray(rawList: unknown[]): A2UiComponentWireDef[] {
  const validItems: A2UiComponentWireDef[] = [];
  const seenIds = new Set<string>();
  for (const item of rawList) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : null;
    const component =
      typeof item.component === "string" && ALLOWED_COMPONENT_SET.has(item.component.trim())
        ? item.component.trim()
        : null;
    if (!id || !component || seenIds.has(id)) continue;
    seenIds.add(id);

    const cleaned: Record<string, unknown> = { ...item, id, component };
    if (Array.isArray(item.children)) {
      cleaned.children = Array.from(
        new Set(
          item.children.filter(
            (c): c is string => typeof c === "string" && c.trim().length > 0 && c !== id,
          ),
        ),
      );
    }
    if (component === "QuickReplies" && Array.isArray(cleaned.options)) {
      cleaned.options = cleaned.options.slice(0, 5);
    }
    validItems.push(cleaned as A2UiComponentWireDef);
  }

  const existingIds = new Set(validItems.map((c) => c.id));
  const sanitized = validItems.map((comp) => {
    if (!Array.isArray(comp.children)) return comp;
    return {
      ...comp,
      children: comp.children.filter((cid) => existingIds.has(cid)),
    };
  });

  if (sanitized.length > 0 && !existingIds.has("root")) {
    const nonRootIds = sanitized.map((c) => c.id);
    return [
      { id: "root", component: "ColumnShell", children: nonRootIds },
      ...sanitized,
    ];
  }
  return sanitized;
}

export function repairA2UiServerEnvelope(
  raw: unknown,
  fallbackSurfaceId: string,
): A2UiServerEnvelope | null {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const textEnvelope: CreateSurfaceEnvelope = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: fallbackSurfaceId,
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "ColumnShell", children: ["bubble"] },
          { id: "bubble", component: "ChefBubble", text: raw.trim() },
        ],
        dataModel: {},
      },
    };
    return validateA2UiServerEnvelope(textEnvelope).valid ? textEnvelope : null;
  }

  if (!isPlainObject(raw)) {
    return null;
  }

  if (typeof raw.text === "string" && raw.text.trim().length > 0 && !MESSAGE_KEYS.some((k) => k in raw)) {
    return repairA2UiServerEnvelope(raw.text, fallbackSurfaceId);
  }

  const matchedKey = MESSAGE_KEYS.find((k) => k in raw);
  if (!matchedKey) {
    return null;
  }

  const body = raw[matchedKey];
  if (!isPlainObject(body)) {
    return null;
  }

  const surfaceId =
    typeof body.surfaceId === "string" && body.surfaceId.trim().length > 0
      ? body.surfaceId.trim()
      : fallbackSurfaceId;

  let candidate: A2UiServerEnvelope;
  if (matchedKey === "createSurface") {
    const components = Array.isArray(body.components)
      ? repairComponentsArray(body.components)
      : [];
    candidate = {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId,
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: typeof body.sendDataModel === "boolean" ? body.sendDataModel : true,
        ...(components.length > 0 ? { components } : {}),
        ...(isPlainObject(body.dataModel) ? { dataModel: body.dataModel } : { dataModel: {} }),
      },
    };
  } else if (matchedKey === "updateComponents") {
    const components = Array.isArray(body.components)
      ? repairComponentsArray(body.components)
      : [];
    if (components.length === 0) {
      return null;
    }
    candidate = {
      version: A2UI_VERSION,
      updateComponents: { surfaceId, components },
    };
  } else if (matchedKey === "updateDataModel") {
    const rawPath = typeof body.path === "string" && body.path.trim() ? body.path.trim() : "/";
    const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
    if (!("value" in body) || body.value === undefined) {
      return null;
    }
    candidate = {
      version: A2UI_VERSION,
      updateDataModel: {
        surfaceId,
        path: normalizedPath,
        value: body.value,
      },
    };
  } else {
    candidate = {
      version: A2UI_VERSION,
      deleteSurface: { surfaceId },
    };
  }

  return validateA2UiServerEnvelope(candidate).valid ? candidate : null;
}

export function extractEnvelopeSurfaceId(envelope: A2UiServerEnvelope): string {
  if ("createSurface" in envelope) return envelope.createSurface.surfaceId;
  if ("updateComponents" in envelope) return envelope.updateComponents.surfaceId;
  if ("updateDataModel" in envelope) return envelope.updateDataModel.surfaceId;
  return envelope.deleteSurface.surfaceId;
}

export function extractEnvelopeComponents(
  envelope: A2UiServerEnvelope,
): readonly A2UiComponentWireDef[] {
  if ("createSurface" in envelope) return envelope.createSurface.components ?? [];
  if ("updateComponents" in envelope) return envelope.updateComponents.components;
  return [];
}

export function normalizeClientActionEnvelope(raw: unknown): A2UiClientActionEnvelope | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const actionObj = isPlainObject(raw.action) ? raw.action : raw;
  const name = typeof actionObj.name === "string" ? actionObj.name.trim() : "";
  if (!name) {
    return null;
  }
  const surfaceId =
    typeof actionObj.surfaceId === "string" && actionObj.surfaceId.trim()
      ? actionObj.surfaceId.trim()
      : LATEST_TURN_SURFACE;
  const sourceComponentId =
    typeof actionObj.sourceComponentId === "string" && actionObj.sourceComponentId.trim()
      ? actionObj.sourceComponentId.trim()
      : "client";
  const context = isPlainObject(actionObj.context) ? actionObj.context : {};
  return {
    version: typeof raw.version === "string" ? raw.version : A2UI_VERSION,
    action: {
      name,
      surfaceId,
      sourceComponentId,
      context,
    },
  };
}
