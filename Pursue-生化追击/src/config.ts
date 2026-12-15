export const GAME_ID = "pursue";
export const DISPLAY_NAME = "生化追击";
export const PACK_ID = "9a37e29b-e827-4822-9b85-692757f074b3";
export const IPC_CHANNEL = "bearcade:ipc";
export const LOBBY_DIMENSION_ID = "minecraft:overworld";

export const ROOM_COUNT = 2;
export const MAX_PLAYERS = 32;
export const MIN_PLAYERS = 2;
export const PARTY_AVAILABLE = true;

/**
 * Current source-world bounds.  The original world stores this arena at
 * x=7000..7447, z=7000..7383.  Exporting from the save (instead of old
 * hand-made slices) keeps the map and all command-system coordinates aligned.
 */
export const MAP_BASE = { x: 0, y: -16, z: 0 };
export const MAP_SOURCE_BASE = { x: 7000, y: -16, z: 7000 };
export const MAP_MIN = { x: 0, y: -16, z: 0 };
export const MAP_MAX = { x: 447, y: 143, z: 383 };

export const TEMPLATE_FROM = MAP_MIN;
export const TEMPLATE_TO = MAP_MAX;
export const ROOM_COPY_ORIGIN = MAP_MIN;
export const TICKING_FROM = { x: 145, y: -16, z: 145 };
export const TICKING_TO = { x: 190, y: 143, z: 220 };
export const PREP_SPAWN = { x: 167, y: 41, z: 179 };
export const TEMPLATE_SPAWN = { x: 167, y: 41, z: 179 };
export const STRUCTURE_ID = "bearcade:pursue_room";

export interface PursuePos {
  x: number;
  y: number;
  z: number;
}

export interface PursueConfig {
  prepSeconds: number;
  doorSeconds: number;
  planeWaitSeconds: number;
  escapeSeconds: number;
  prepSpawn: PursuePos;
}

export const PURSUE_CONFIG_DEFAULTS: PursueConfig = {
  prepSeconds: 60,
  doorSeconds: 35,
  planeWaitSeconds: 60,
  escapeSeconds: 40,
  prepSpawn: PREP_SPAWN,
};

export interface MapPiece {
  id: string;
  origin: PursuePos;
  size: PursuePos;
}

/** Fresh 7×6 slices exported from the source world in stable X/Y/Z order. */
export const MAP_PIECES: MapPiece[] = Array.from(
  { length: 6 },
  (_, zIndex) =>
    Array.from({ length: 7 }, (_, xIndex): MapPiece => ({
      id: `pursue_${xIndex}_${zIndex}`,
      origin: {
        x: MAP_SOURCE_BASE.x + xIndex * 64,
        y: MAP_SOURCE_BASE.y,
        z: MAP_SOURCE_BASE.z + zIndex * 64,
      },
      size: { x: 64, y: 160, z: 64 },
    })),
).flat();
