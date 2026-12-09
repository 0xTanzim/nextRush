export interface ConferenceRoom {
  readonly id: string;
  readonly name: string;
  readonly capacity: number;
}

export interface RoomInput {
  readonly name: string;
  readonly capacity: number;
}

const SEED_ROOMS: readonly ConferenceRoom[] = [
  { id: 'atlas', name: 'Atlas', capacity: 12 },
  { id: 'orion', name: 'Orion', capacity: 6 },
];

const rooms: ConferenceRoom[] = SEED_ROOMS.map((room) => ({ ...room }));

export function listRooms(): ConferenceRoom[] {
  return rooms.map((room) => ({ ...room }));
}

export function findRoom(id: string): ConferenceRoom | undefined {
  return rooms.find((room) => room.id === id);
}

export function createRoom(input: RoomInput): ConferenceRoom {
  const room: ConferenceRoom = { id: crypto.randomUUID(), ...input };
  rooms.push(room);
  return { ...room };
}

export function replaceRoom(id: string, input: RoomInput): ConferenceRoom | undefined {
  const index = rooms.findIndex((room) => room.id === id);
  if (index === -1) return undefined;

  const room: ConferenceRoom = { id, ...input };
  rooms[index] = room;
  return { ...room };
}

export function patchRoom(id: string, patch: Partial<RoomInput>): ConferenceRoom | undefined {
  const index = rooms.findIndex((room) => room.id === id);
  if (index === -1) return undefined;

  const room: ConferenceRoom = { ...rooms[index], ...patch, id };
  rooms[index] = room;
  return { ...room };
}

export function deleteRoom(id: string): boolean {
  const index = rooms.findIndex((room) => room.id === id);
  if (index === -1) return false;

  rooms.splice(index, 1);
  return true;
}
