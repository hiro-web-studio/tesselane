import {
  TesselaneHttpError,
  readJsonBody,
} from "tesselane/server";

import type {
  TesselaneApiContext,
} from "tesselane/server";

// Demo storage only: it lives in server memory and resets on restart.
const reservations: { id: number; name: string }[] = [];

export function GET() {
  return Response.json({ reservations });
}

export async function POST({
  request,
}: TesselaneApiContext) {
  const body = (await readJsonBody(request)) as {
    name?: unknown;
  };

  if (
    typeof body?.name !== "string" ||
    body.name.trim() === ""
  ) {
    throw new TesselaneHttpError(422, "name is required");
  }

  const reservation = {
    id: reservations.length + 1,
    name: body.name.trim(),
  };

  reservations.push(reservation);

  return Response.json(reservation, {
    status: 201,
    headers: {
      location: `/api/reservations/${reservation.id}`,
    },
  });
}
