/* WebGPU board pipeline (Task 7): one board-triangle pass colored by a
   square-flag storage buffer, one instanced sprite pass sampling the
   procedural piece/glyph atlas. All geometry math is in canvas device
   pixels; the board is the largest centered square inside the canvas. */
import { colorOf, FLAG_EP, typeOf } from '../engine/board.js';
import { buildAtlas, pieceTile } from './pieces.js';

/* Palette mirrors styles.css: --bg #262421, --light-sq #ebecd0, --dark-sq #739552. */
const CLEAR_RGB = [38 / 255, 36 / 255, 33 / 255];
const LIGHT_RGB = [235 / 255, 236 / 255, 208 / 255];
const DARK_RGB = [115 / 255, 149 / 255, 82 / 255];

const UNIFORM_BYTES = 64;
const FLAGS_BYTES = 256; /* 64 u32 */
const MAX_SPRITES = 96; /* <= 32 pieces + 16 glyphs + drag headroom */
const SPRITE_BYTES = MAX_SPRITES * 16;
const TILE_PX = 128;

/* Square flag bits (see plan Task 7). */
const FLAG_SELECTED = 1;
const FLAG_LAST_FROM = 2;
const FLAG_LAST_TO = 4;
const FLAG_CHECK = 8;
const FLAG_HOVER = 16;
const FLAG_CURSOR = 32;
const FLAG_LEGAL_DOT = 64;
const FLAG_LEGAL_RING = 128;
const FLAG_DRAG_TARGET = 256;

/* FrameUniforms is a flat f32 array so JS and WGSL share one index map:
   0 originX, 1 originY, 2 boardSize, 3 flip, 4-6 lightColor, 8-10
   darkColor, 13 width, 14 height. width/height extend the plan's struct
   into its tail padding; the vertex stages need them for px-to-clip. */
const UNIFORM_STRUCT_HEAD = `
struct FrameUniforms {
  data : array<f32, 16>,
};

struct VsOut {
  @builtin(position) pos : vec4f,
  @location(0) uv : vec2f,
}
`;

const BOARD_WGSL = `${UNIFORM_STRUCT_HEAD}
@group(0) @binding(0) var<uniform> uniforms : FrameUniforms;
@group(0) @binding(1) var<storage, read> flags : array<u32>;

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VsOut {
  /* Oversized triangle covering the whole canvas; uv stays board-relative
     and may leave [0,1] so the fragment can paint the frame background. */
  let corners = array<vec2f, 3>(
    vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0),
  );
  let clip = vec4f(corners[vi], 0.0, 1.0);
  let px = (clip.xy * 0.5 + 0.5) * vec2f(uniforms.data[13], uniforms.data[14]);
  let uv = (px - vec2f(uniforms.data[0], uniforms.data[1])) / uniforms.data[2];

  return VsOut(clip, uv);
}

fn squareIndex(uv : vec2f) -> i32 {
  /* uv in [0,1] over the board quad; y down */
  let col = i32(uv.x * 8.0);
  let row = i32(uv.y * 8.0);

  if (col < 0 || col > 7 || row < 0 || row > 7) {
    return -1;
  }

  let file = select(col, 7 - col, uniforms.data[3] > 0.5);
  let rank = select(7 - row, row, uniforms.data[3] > 0.5);

  return rank * 8 + file;
}

@fragment
fn fs_main(@location(0) uv : vec2f) -> @location(0) vec4f {
  let sq = squareIndex(uv);

  if (sq < 0) {
    return vec4f(${CLEAR_RGB[0]}, ${CLEAR_RGB[1]}, ${CLEAR_RGB[2]}, 1.0); /* frame bg #262421 */
  }

  let flag = flags[sq];
  /* Checker parity uses BOARD file/rank (not display coords) so a1 is dark
     and h1 light regardless of flip: file+rank even -> dark. */
  let file = sq % 8;
  let rank = sq / 8;
  let dark = vec3f(uniforms.data[8], uniforms.data[9], uniforms.data[10]);
  let light = vec3f(uniforms.data[4], uniforms.data[5], uniforms.data[6]);
  var color = select(dark, light, (file + rank) % 2 == 0);

  if ((flag & 2u) != 0u || (flag & 4u) != 0u) { /* last move tint */
    color = mix(color, vec3f(0.93, 0.83, 0.35), 0.35);
  }

  if ((flag & 1u) != 0u) { /* selected */
    color = mix(color, vec3f(0.93, 0.83, 0.35), 0.55);
  }

  if ((flag & 16u) != 0u) { /* hover */
    color = mix(color, vec3f(1.0), 0.10);
  }

  if ((flag & 8u) != 0u) { /* check: red radial */
    let c = fract(uv * 8.0) - 0.5;
    let d = length(c);

    color = mix(color, vec3f(0.85, 0.15, 0.15), smoothstep(0.55, 0.1, d) * 0.75);
  }

  if ((flag & 64u) != 0u || (flag & 128u) != 0u) { /* legal dot / capture ring */
    let c = fract(uv * 8.0) - 0.5;
    let d = length(c);

    if ((flag & 128u) != 0u) {
      if (d > 0.36 && d < 0.44) {
        color = mix(color, vec3f(0.0), 0.35);
      }
    } else {
      if (d < 0.13) {
        color = mix(color, vec3f(0.0), 0.35);
      }
    }
  }

  if ((flag & 32u) != 0u) { /* keyboard cursor ring */
    let c = fract(uv * 8.0);
    let edge = min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y));

    if (edge < 0.045) {
      color = mix(color, vec3f(1.0), 0.85);
    }
  }

  if ((flag & 256u) != 0u) { /* drag target tint */
    color = mix(color, vec3f(0.4, 0.75, 0.4), 0.30);
  }

  return vec4f(color, 1.0);
}
`;

const SPRITE_WGSL = `${UNIFORM_STRUCT_HEAD}
struct Sprite {
  center : vec2f,
  halfSize : f32,
  tile : u32,
}

@group(0) @binding(0) var<uniform> uniforms : FrameUniforms;
@group(0) @binding(1) var<storage, read> sprites : array<Sprite>;
@group(0) @binding(2) var atlasSamp : sampler;
@group(0) @binding(3) var atlasTex : texture_2d<f32>;

@vertex
fn vs_main(@builtin(vertex_index) vi : u32, @builtin(instance_index) ii : u32) -> VsOut {
  let sp = sprites[ii];
  let quad = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );
  let corner = quad[vi];
  let px = sp.center + corner * sp.halfSize;
  let clip = vec4f(
    px.x / uniforms.data[13] * 2.0 - 1.0,
    1.0 - px.y / uniforms.data[14] * 2.0,
    0.0,
    1.0,
  );
  /* Atlas is 8x6 tiles, v down; corner (-1,-1) is the tile top-left. */
  let local = (corner + vec2f(1.0)) * 0.5;
  let col = f32(sp.tile % 8u);
  let row = f32(sp.tile / 8u);
  let uv = (vec2f(col, row) + local) / vec2f(8.0, 6.0);

  return VsOut(clip, uv);
}

@fragment
fn fs_main(@location(0) uv : vec2f) -> @location(0) vec4f {
  let c = textureSample(atlasTex, atlasSamp, uv);

  if (c.a < 0.5) {
    discard;
  }

  return c;
}
`;

/**
 * @typedef {object} Frame
 * @property {import('../engine/board.js').State} state - position being displayed
 * @property {boolean} flipped - true when black sits at the bottom
 * @property {number} selected - selected square index, or -1
 * @property {Array<import('../engine/board.js').Move>} legalMoves - moves available from `selected` (or [])
 * @property {{from: number, to: number}|null} lastMove - squares of the most recent move
 * @property {number} checkSq - king square in check, or -1
 * @property {number} hoverSq - hovered square, or -1
 * @property {number} cursorSq - keyboard cursor square, or -1
 * @property {{move: import('../engine/board.js').Move, x: number, y: number}|null} drag - piece following the pointer (px, canvas space)
 */

/**
 * @typedef {object} Renderer
 * @property {function(Frame): void} render - draw one frame and present
 * @property {function(): void} resize - sync the canvas backing size to its CSS size
 * @property {boolean} destroyed - true once the GPU device is lost
 */

/**
 * Write one sprite record (16 bytes: center vec2f, halfSize f32, tile u32)
 * into the scratch views over the sprite buffer.
 *
 * @param {Float32Array} f32 - float view of the scratch buffer
 * @param {Uint32Array} u32 - u32 view of the same buffer
 * @param {number} index - sprite slot
 * @param {number} cx - center x in canvas px
 * @param {number} cy - center y in canvas px
 * @param {number} half - half edge in canvas px
 * @param {number} tile - atlas tile index
 * @returns {void}
 */
function writeSprite(f32, u32, index, cx, cy, half, tile) {
    const base = index * 4;

    f32[base] = cx;
    f32[base + 1] = cy;
    f32[base + 2] = half;
    u32[base + 3] = tile;
}

/**
 * Read the atlas pixels and upload them as an rgba8 texture.
 *
 * @param {object} device - WebGPU device
 * @param {object} atlas - atlas from buildAtlas
 * @returns {object} the created texture
 */
function createAtlasTexture(device, atlas) {
    const ctx = atlas.canvas.getContext('2d');
    const width = atlas.canvas.width;
    const height = atlas.canvas.height;
    const { data } = ctx.getImageData(0, 0, width, height);
    const texture = device.createTexture({
        size: [width, height, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    device.queue.writeTexture(
        { texture, mipLevel: 0, origin: { x: 0, y: 0 } },
        data,
        { bytesPerRow: width * 4, rowsPerImage: height },
        { width, height, depthOrArrayLayers: 1 },
    );

    return texture;
}

/**
 * Create the board renderer: adapter, device, swapchain context, atlas
 * texture, two pipelines and their bind groups over shared buffers.
 *
 * @param {object} canvas - the board canvas element (CSS-sized square)
 * @returns {Promise<Renderer>} renderer bound to the canvas
 */
async function createRenderer(canvas) {
    if (!navigator.gpu) {
        throw new Error('WebGPU unavailable');
    }

    const adapter = await navigator.gpu.requestAdapter();

    if (!adapter) {
        throw new Error('WebGPU unavailable');
    }

    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    const format = navigator.gpu.getPreferredCanvasFormat();

    context.configure({ device, format, alphaMode: 'opaque' });

    const atlas = buildAtlas(TILE_PX);
    const texture = createAtlasTexture(device, atlas);
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const uniformBuffer = device.createBuffer({
        size: UNIFORM_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const flagsBuffer = device.createBuffer({
        size: FLAGS_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const spriteBuffer = device.createBuffer({
        size: SPRITE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const uniformData = new Float32Array(UNIFORM_BYTES / 4);
    const flagData = new Uint32Array(FLAGS_BYTES / 4);
    const spriteData = new ArrayBuffer(SPRITE_BYTES);
    const spriteF32 = new Float32Array(spriteData);
    const spriteU32 = new Uint32Array(spriteData);

    uniformData[4] = LIGHT_RGB[0];
    uniformData[5] = LIGHT_RGB[1];
    uniformData[6] = LIGHT_RGB[2];
    uniformData[8] = DARK_RGB[0];
    uniformData[9] = DARK_RGB[1];
    uniformData[10] = DARK_RGB[2];

    const boardModule = device.createShaderModule({ code: BOARD_WGSL });
    const spriteModule = device.createShaderModule({ code: SPRITE_WGSL });
    const boardPipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: boardModule, entryPoint: 'vs_main' },
        fragment: { module: boardModule, entryPoint: 'fs_main', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
    });
    const spritePipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: spriteModule, entryPoint: 'vs_main' },
        fragment: { module: spriteModule, entryPoint: 'fs_main', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
    });
    const boardBindGroup = device.createBindGroup({
        layout: boardPipeline.getBindGroupLayout(0),
        entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: { buffer: flagsBuffer } },
        ],
    });
    const spriteBindGroup = device.createBindGroup({
        layout: spritePipeline.getBindGroupLayout(0),
        entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: { buffer: spriteBuffer } },
            { binding: 2, resource: sampler },
            { binding: 3, resource: texture.createView() },
        ],
    });

    let destroyed = false;

    device.lost.then(() => {
        destroyed = true;
    });

    /**
     * Sync the canvas backing store to its CSS size times devicePixelRatio.
     *
     * @returns {void}
     */
    const resize = () => {
        const dpr = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const height = Math.max(1, Math.round(canvas.clientHeight * dpr));

        if (canvas.width !== width) {
            canvas.width = width;
        }

        if (canvas.height !== height) {
            canvas.height = height;
        }
    };

    /**
     * Draw one frame: uniforms, square flags, sprites, then a single
     * render pass (board triangle, instanced sprite quads) and present.
     *
     * @param {Frame} frame - the frame to display
     * @returns {void}
     */
    const render = (frame) => {
        if (destroyed) {
            return;
        }

        const width = canvas.width;
        const height = canvas.height;
        const boardSize = Math.min(width, height);
        const originX = (width - boardSize) / 2;
        const originY = (height - boardSize) / 2;
        const cell = boardSize / 8;
        const flipped = frame.flipped;

        /**
         * Board square -> display-space center in canvas px. displayRow =
         * flipped ? rank : 7 - rank (a1 top-left when flipped, bottom-left
         * otherwise); the plan's prose formula had these inverted.
         *
         * @param {number} sq - board square index
         * @returns {number[]} center [x, y] in canvas px
         */
        const centerOf = (sq) => {
            const file = sq & 7;
            const rank = sq >> 3;
            const displayCol = flipped ? 7 - file : file;
            const displayRow = flipped ? rank : 7 - rank;

            return [originX + (displayCol + 0.5) * cell, originY + (displayRow + 0.5) * cell];
        };

        /**
         * Inverse of centerOf: canvas px to board square, or -1 off-board.
         *
         * @param {number} x - pointer x in canvas px
         * @param {number} y - pointer y in canvas px
         * @returns {number} board square index, or -1
         */
        const squareFromPx = (x, y) => {
            const displayCol = Math.floor((x - originX) / cell);
            const displayRow = Math.floor((y - originY) / cell);

            if (displayCol < 0 || displayCol > 7 || displayRow < 0 || displayRow > 7) {
                return -1;
            }

            const file = flipped ? 7 - displayCol : displayCol;
            const rank = flipped ? displayRow : 7 - displayRow;

            return rank * 8 + file;
        };

        uniformData[0] = originX;
        uniformData[1] = originY;
        uniformData[2] = boardSize;
        uniformData[3] = flipped ? 1 : 0;
        uniformData[13] = width;
        uniformData[14] = height;
        device.queue.writeBuffer(uniformBuffer, 0, uniformData);

        flagData.fill(0);

        /**
         * OR a flag bit onto a board square, ignoring out-of-range indices.
         *
         * @param {number} sq - square index, or -1
         * @param {number} bit - flag bit to set
         * @returns {void}
         */
        const setFlag = (sq, bit) => {
            if (sq >= 0 && sq < 64) {
                flagData[sq] |= bit;
            }
        };

        setFlag(frame.selected, FLAG_SELECTED);

        if (frame.lastMove) {
            setFlag(frame.lastMove.from, FLAG_LAST_FROM);
            setFlag(frame.lastMove.to, FLAG_LAST_TO);
        }

        setFlag(frame.checkSq, FLAG_CHECK);
        setFlag(frame.hoverSq, FLAG_HOVER);
        setFlag(frame.cursorSq, FLAG_CURSOR);

        for (const move of frame.legalMoves) {
            const occupant = frame.state.board[move.to];
            const captures = move.flag === FLAG_EP
                || (occupant !== 0 && colorOf(occupant) !== frame.state.turn);

            flagData[move.to] |= captures ? FLAG_LEGAL_RING : FLAG_LEGAL_DOT;
        }

        if (frame.drag) {
            setFlag(squareFromPx(frame.drag.x, frame.drag.y), FLAG_DRAG_TARGET);
        }

        device.queue.writeBuffer(flagsBuffer, 0, flagData);

        let spriteCount = 0;

        for (let sq = 0; sq < 64; sq += 1) {
            const piece = frame.state.board[sq];

            if (piece === 0) {
                continue;
            }

            const [cx, cy] = centerOf(sq);

            writeSprite(spriteF32, spriteU32, spriteCount, cx, cy, cell * 0.5, pieceTile(colorOf(piece), typeOf(piece)));
            spriteCount += 1;
        }

        /* Coordinate glyphs: files inside the bottom display row (bottom-right
           corner of each square), ranks inside the left display column
           (top-left corner); white glyph on dark squares, dark on light.
           `line` doubles as the display column (files) and row (ranks). */
        for (let line = 0; line < 8; line += 1) {
            const file = flipped ? 7 - line : line;
            const bottomRank = flipped ? 7 : 0;
            const fileSq = bottomRank * 8 + file;
            const [fcx, fcy] = centerOf(fileSq);

            writeSprite(
                spriteF32,
                spriteU32,
                spriteCount,
                fcx + cell * 0.28,
                fcy + cell * 0.28,
                cell * 0.09,
                atlas.glyphTile(String.fromCharCode(97 + file), (file + bottomRank) % 2 === 1),
            );
            spriteCount += 1;

            const rank = flipped ? line : 7 - line;
            const leftFile = flipped ? 7 : 0;
            const rankSq = rank * 8 + leftFile;
            const [rcx, rcy] = centerOf(rankSq);

            writeSprite(
                spriteF32,
                spriteU32,
                spriteCount,
                rcx - cell * 0.28,
                rcy - cell * 0.28,
                cell * 0.09,
                atlas.glyphTile(String(rank + 1), (leftFile + rank) % 2 === 1),
            );
            spriteCount += 1;
        }

        /* The dragged piece renders last, enlarged, at the pointer. */
        if (frame.drag) {
            const dragged = frame.state.board[frame.drag.move.from];

            if (dragged !== 0) {
                writeSprite(spriteF32, spriteU32, spriteCount, frame.drag.x, frame.drag.y, cell * 0.5 * 1.12, pieceTile(colorOf(dragged), typeOf(dragged)));
                spriteCount += 1;
            }
        }

        device.queue.writeBuffer(spriteBuffer, 0, spriteData, 0, spriteCount * 16);

        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            colorAttachments: [{
                view: context.getCurrentTexture().createView(),
                clearValue: { r: CLEAR_RGB[0], g: CLEAR_RGB[1], b: CLEAR_RGB[2], a: 1 },
                loadOp: 'clear',
                storeOp: 'store',
            }],
        });

        pass.setPipeline(boardPipeline);
        pass.setBindGroup(0, boardBindGroup);
        pass.draw(3, 1);
        pass.setPipeline(spritePipeline);
        pass.setBindGroup(0, spriteBindGroup);
        pass.draw(6, spriteCount);
        pass.end();
        device.queue.submit([encoder.finish()]);
    };

    return {
        render,
        resize,
        /**
         * Whether the GPU device has been lost.
         *
         * @returns {boolean} true once the device is lost
         */
        get destroyed() {
            return destroyed;
        },
    };
}

export { createRenderer };
