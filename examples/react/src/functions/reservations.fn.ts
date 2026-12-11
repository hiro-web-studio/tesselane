import {
  TesselaneHttpError,
  defineServerFunction,
} from "tesselane/server";

// Demo storage only: it lives in server memory and resets on restart.
const taken = new Set<string>();

export const reserveSlot = defineServerFunction({
  // Validate untrusted input. Without `input`, the TypeScript type below
  // would not be checked at runtime.
  input: (value: unknown) => {
    const slot = (value as { slot?: unknown } | null)?.slot;

    if (typeof slot !== "string" || slot === "") {
      throw new TesselaneHttpError(422, "slot is required");
    }

    return { slot };
  },

  handler: async ({ slot }) => {
    // This is a public endpoint: authorize the caller here when needed,
    // for example from the request cookie in the second argument.
    if (taken.has(slot)) {
      throw new TesselaneHttpError(409, `${slot} is already reserved`);
    }

    taken.add(slot);

    return { slot, total: taken.size };
  },
});
