// Sculpts the faces of a d2 after a historical coin and bakes them for the dice renderer.
// Run scripts/coin/bake.sh, which needs Baku (https://github.com/anomalyco/baku).

const GRID = 360;
const PIXELS = 256;
/** Half the width of an atlas cell, in coin radii. Matches layoutOf in client/src/dice-mesh.ts. */
const HALF = 0.959;
const SLOPE_RANGE = 1.5;

/** Strokes of each letter as x1, y1, x2, y2 in a unit box. */
const LETTERS = {
  A: [
    [0, 0, 0.35, 1],
    [0.35, 1, 0.7, 0],
    [0.15, 0.4, 0.55, 0.4],
  ],
  M: [
    [0, 0, 0.1, 1],
    [0.1, 1, 0.4, 0.2],
    [0.4, 0.2, 0.7, 1],
    [0.7, 1, 0.8, 0],
  ],
  Q: [
    [0.3, 1, 0, 0.5],
    [0, 0.5, 0.3, 0],
    [0.3, 0, 0.6, 0.5],
    [0.6, 0.5, 0.3, 1],
    [0.35, 0.2, 0.7, -0.1],
  ],
  V: [
    [0, 1, 0.35, 0],
    [0.35, 0, 0.7, 1],
  ],
  P: [
    [0, 0, 0, 1],
    [0, 1, 0.55, 0.95],
    [0.55, 0.95, 0.6, 0.6],
    [0.6, 0.6, 0, 0.48],
  ],
  R: [
    [0, 0, 0, 1],
    [0, 1, 0.55, 0.95],
    [0.55, 0.95, 0.55, 0.6],
    [0.55, 0.6, 0, 0.5],
    [0.2, 0.5, 0.65, 0],
  ],
  I: [[0.3, 0, 0.3, 1]],
  N: [
    [0, 0, 0, 1],
    [0, 1, 0.65, 0],
    [0.65, 0, 0.65, 1],
  ],
  C: [
    [0.6, 0.95, 0.15, 0.9],
    [0.15, 0.9, 0, 0.5],
    [0, 0.5, 0.15, 0.1],
    [0.15, 0.1, 0.6, 0.05],
  ],
  E: [
    [0, 0, 0, 1],
    [0, 1, 0.55, 1],
    [0, 0.5, 0.45, 0.5],
    [0, 0, 0.55, 0],
  ],
  S: [
    [0.6, 0.9, 0.1, 0.95],
    [0.1, 0.95, 0.05, 0.6],
    [0.05, 0.6, 0.55, 0.4],
    [0.55, 0.4, 0.5, 0.05],
    [0.5, 0.05, 0, 0.1],
  ],
  O: [
    [0.3, 1, 0, 0.5],
    [0, 0.5, 0.3, 0],
    [0.3, 0, 0.6, 0.5],
    [0.6, 0.5, 0.3, 1],
  ],
  L: [
    [0, 1, 0, 0],
    [0, 0, 0.55, 0],
  ],
};

const line = (width, ...points) =>
  points.slice(1).map((to, i) => ({ from: points[i], to, width, height: 1 }));
/** Passes through the points on a smooth path. */
const curve = (width, ...points) =>
  line(
    width,
    ...points.slice(1).flatMap((to, i) => {
      const from = points[i];
      const before = points[i - 1] ?? from;
      const after = points[i + 2] ?? to;
      return [0, 0.25, 0.5, 0.75].map((t) =>
        [0, 1].map(
          (k) =>
            0.5 *
            (2 * from[k] +
              (to[k] - before[k]) * t +
              (2 * before[k] - 5 * from[k] + 4 * to[k] - after[k]) * t ** 2 +
              (3 * from[k] - before[k] - 3 * to[k] + after[k]) * t ** 3),
        ),
      );
    }),
    points.at(-1),
  );
const dot = (x, y, width) => ({ from: [x, y], to: [x, y], width, height: 1.1 });
const arc = (width, [x, y], [rx, ry], from = 0, to = 360) =>
  line(
    width,
    ...Array.from({ length: 49 }, (_, i) => {
      const angle = ((from + ((to - from) * i) / 48) * Math.PI) / 180;
      return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
    }),
  );

/** Letters run from one angle to the other, clockwise from the top, with their tops away from the center or toward it. */
function legend(text, [cx, cy], radius, size, from, to, width = 15) {
  const facing = to > from ? 1 : -1;
  return [...text].flatMap((letter, i) => {
    const angle = ((from + (i * (to - from)) / (text.length - 1)) * Math.PI) / 180;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const place = (x, y) => {
      const across = facing * (x - 0.3) * size * 0.85;
      const out = radius + facing * (y - 0.5) * size;
      return [cx + out * s + across * c, cy - out * c + across * s];
    };
    return LETTERS[letter].flatMap(([ax, ay, bx, by]) => line(width, place(ax, ay), place(bx, by)));
  });
}

const row = (text, [x, y], step, size, width) =>
  [...text].flatMap((letter, i) =>
    LETTERS[letter].flatMap(([ax, ay, bx, by]) =>
      line(
        width,
        [x + i * step + ax * size * 0.75, y - ay * size],
        [x + i * step + bx * size * 0.75, y - by * size],
      ),
    ),
  );

/** A swelling surface that rises from its outline over the bevel. */
const body = (height, bevel, ...points) => ({ bevel, height, points });

const cross = [
  ...arc(13, [345, 322], [198, 192]),
  ...line(13, [326, 128], [334, 300], [330, 512]),
  ...line(13, [366, 128], [364, 320], [368, 512]),
  ...line(13, [150, 300], [330, 308], [542, 330]),
  ...line(13, [150, 342], [340, 348], [540, 372]),
  ...line(12, [392, 226], [436, 224], [462, 256], [460, 296]),
  ...line(12, [392, 226], [390, 290]),
  ...line(12, [300, 226], [250, 232], [228, 262], [232, 280]),
  ...line(12, [236, 374], [306, 378], [304, 444], [234, 442], [236, 374]),
  ...line(12, [396, 396], [398, 450], [440, 448], [470, 410]),
  dot(414, 258, 30),
  dot(274, 262, 30),
  dot(272, 408, 32),
  dot(432, 412, 32),
  ...legend("PRINCESPOLONIE", [340, 330], 258, 66, 12, 348),
];

const bird = [
  ...arc(17, [322, 347], [160, 178]),
  ...line(15, [300, 322], [322, 312], [334, 288], [333, 258], [346, 234], [372, 223], [398, 230]),
  ...line(15, [398, 230], [414, 250], [442, 262], [414, 274]),
  ...line(13, [414, 274], [424, 300], [432, 335], [424, 372], [398, 394], [358, 400], [326, 386]),
  ...line(12, [326, 192], [346, 224]),
  ...line(12, [381, 183], [380, 216]),
  ...line(12, [410, 190], [402, 220]),
  ...line(12, [436, 206], [418, 232]),
  dot(374, 258, 22),
  ...line(17, [246, 244], [276, 280], [308, 318]),
  dot(243, 241, 24),
  ...line(20, [208, 274], [250, 294], [290, 316]),
  ...line(22, [200, 322], [255, 336], [318, 340]),
  ...line(24, [194, 360], [250, 358], [320, 350]),
  ...line(24, [204, 398], [256, 378], [322, 360]),
  ...line(24, [234, 434], [276, 400], [328, 370]),
  ...line(12, [360, 292], [356, 314]),
  ...line(12, [380, 296], [380, 322]),
  ...line(12, [400, 294], [404, 318]),
  dot(348, 346, 15),
  dot(376, 340, 14),
  dot(404, 342, 14),
  dot(362, 368, 15),
  dot(390, 364, 15),
  dot(412, 366, 14),
  ...line(14, [352, 402], [350, 446], [326, 472]),
  ...line(14, [350, 446], [366, 474]),
  ...line(14, [392, 398], [396, 444], [378, 474]),
  ...line(14, [396, 444], [420, 470]),
  ...line(20, [352, 68], [356, 128]),
  ...line(20, [318, 104], [396, 98]),
  ...legend("PRINCESPOLONIE", [325, 340], 258, 66, 24, 336),
];

const roma = [
  ...arc(10, [475, 448], [398, 398]),
  body(
    1.5,
    80,
    [470, 330],
    [600, 300],
    [622, 330],
    [638, 378],
    [674, 408],
    [638, 426],
    [634, 448],
    [644, 470],
    [632, 488],
    [640, 520],
    [622, 552],
    [562, 570],
    [566, 640],
    [572, 690],
    [470, 690],
    [400, 620],
    [380, 480],
    [400, 400],
  ),
  body(
    1.7,
    90,
    [240, 270],
    [290, 215],
    [340, 178],
    [420, 160],
    [520, 158],
    [600, 165],
    [708, 184],
    [652, 238],
    [632, 300],
    [560, 302],
    [490, 332],
    [410, 362],
    [330, 372],
    [270, 332],
  ),
  body(1.1, 50, [450, 690], [576, 690], [584, 800], [440, 745]),
  ...curve(20, [158, 216], [226, 262], [300, 276], [366, 290]),
  ...curve(20, [160, 250], [246, 296], [344, 312]),
  ...curve(18, [204, 292], [270, 326], [330, 334]),
  ...arc(13, [365, 370], [28, 28]),
  dot(365, 370, 18),
  ...curve(15, [404, 344], [500, 296], [600, 242], [704, 188]),
  ...line(12, [424, 300], [500, 232], [590, 172]),
  ...line(12, [416, 290], [424, 236], [436, 184]),
  ...line(12, [428, 290], [452, 236], [480, 190]),
  ...line(16, [498, 336], [556, 306], [622, 312]),
  ...line(10, [536, 346], [570, 332], [604, 346]),
  ...line(10, [540, 358], [574, 366], [602, 352]),
  dot(578, 348, 14),
  ...line(11, [600, 456], [636, 456]),
  ...line(11, [600, 486], [638, 484]),
  ...curve(14, [322, 412], [376, 440], [430, 424], [484, 378]),
  ...curve(14, [400, 400], [440, 392], [478, 360]),
  ...curve(14, [440, 462], [490, 452]),
  ...curve(18, [304, 566], [356, 540], [440, 538]),
  ...curve(18, [398, 520], [440, 500]),
  ...curve(18, [304, 628], [366, 596], [454, 600]),
  ...curve(18, [326, 676], [360, 650], [396, 640]),
  ...curve(18, [278, 768], [292, 716], [344, 702]),
  ...curve(18, [336, 786], [368, 740], [388, 684]),
  ...curve(18, [424, 758], [444, 710], [418, 650]),
  ...curve(14, [400, 800], [452, 830]),
  ...line(11, [462, 504], [520, 500]),
  ...line(12, [484, 504], [496, 582]),
  dot(497, 582, 18),
  ...curve(14, [424, 630], [490, 656], [562, 664]),
  ...[478, 500, 522, 544, 564].flatMap((x) => line(10, [x, 690], [x + 2, 738])),
  ...line(16, [450, 750], [520, 780], [592, 806]),
  ...curve(15, [210, 318], [236, 372], [270, 440], [336, 484]),
  ...curve(13, [170, 436], [224, 422], [300, 468]),
  ...[
    [282, 130],
    [330, 118],
    [380, 108],
    [430, 104],
    [480, 108],
    [530, 118],
    [580, 128],
  ].map(([x, y]) => dot(x, y, 15)),
  ...legend("LMANLI", [475, 448], 318, 78, 142, 62, 13),
  ...legend("PROQ", [475, 448], 330, 66, 272, 232, 13),
];

const horses = [0, 1, 2, 3].flatMap((k) => {
  const [x, y] = [k * 62, k * -14];
  return [
    ...curve(44, [1480 + x, 420 + y], [1500 + x, 350 + y], [1494 + x, 276 + y]),
    ...line(30, [1494 + x, 262 + y], [1546 + x, 336 + y]),
    ...line(11, [1482 + x, 262 + y], [1486 + x, 226 + y]),
    dot(1550 + x, 342 + y, 20),
    ...curve(18, [1500 + x, 470], [1502 + x, 544], [1498 + x, 618]),
    dot(1502 + x, 546, 18),
    dot(1498 + x, 622, 24),
  ];
});
const hindLegs = [0, 1, 2, 3, 4, 5, 6].flatMap((k) => {
  const x = k * 37;
  return [
    ...line(16, [1196 + x, 476], [1164 + x, 568], [1182 + x, 626]),
    dot(1164 + x, 570, 17),
    dot(1186 + x, 630, 21),
  ];
});

const quadriga = [
  ...arc(10, [1382, 450], [398, 398]),
  body(
    1.7,
    50,
    [1180, 384],
    [1260, 366],
    [1400, 390],
    [1500, 392],
    [1560, 380],
    [1680, 380],
    [1700, 430],
    [1590, 476],
    [1450, 492],
    [1330, 482],
    [1250, 444],
    [1180, 440],
  ),
  body(1.2, 30, [1050, 232], [1100, 200], [1170, 210], [1192, 262], [1164, 330], [1060, 322]),
  body(0.8, 20, [1000, 300], [1172, 326], [1160, 420], [984, 404]),
  ...horses,
  ...hindLegs,
  ...arc(13, [1048, 536], [47, 96]),
  ...line(11, [1014, 478], [1082, 594]),
  ...line(11, [1082, 478], [1014, 594]),
  ...line(15, [1000, 302], [1060, 334], [1172, 330]),
  ...line(15, [982, 404], [1124, 426]),
  dot(1136, 152, 44),
  ...line(20, [1092, 276], [1140, 232], [1214, 186]),
  ...line(11, [1194, 236], [1444, 288]),
  ...line(11, [1200, 248], [1420, 328]),
  ...line(11, [1204, 256], [1300, 326], [1430, 396]),
  ...line(34, [1300, 120], [1370, 142], [1440, 156]),
  ...line(18, [1430, 156], [1560, 172]),
  dot(1300, 74, 32),
  ...line(18, [1340, 108], [1400, 62], [1476, 58]),
  ...line(15, [1370, 122], [1440, 92], [1526, 92]),
  ...line(15, [1400, 136], [1460, 120], [1526, 128]),
  ...line(12, [1300, 138], [1220, 176]),
  ...arc(10, [1204, 166], [20, 20]),
  ...line(16, [1036, 658], [1700, 658]),
  ...row("LSVLLAIM", [1150, 756], 60, 70, 13),
];

/** Each frame gives the center and radius of a face in the reference photograph its strokes trace. */
const COINS = {
  polonie: [
    { name: "cross", strokes: cross, center: [334, 334], radius: 334, seed: 3, wear: 0.8 },
    { name: "bird", strokes: bird, center: [334, 334], radius: 334, seed: 8, wear: 0.8 },
  ],
  sulla: [
    {
      name: "quadriga",
      strokes: quadriga,
      center: [1382, 450],
      radius: 430,
      clip: 398,
      seed: 5,
      wear: 0.25,
    },
    {
      name: "roma",
      strokes: roma,
      center: [475, 448],
      radius: 430,
      clip: 398,
      seed: 11,
      wear: 0.25,
    },
  ],
};

const fade = (from, to, value) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function noise(seed) {
  const at = (x, y) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43_758.5453;
    return n - Math.floor(n);
  };
  return (x, y) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [fade(0, 1, x - i), fade(0, 1, y - j)];
    const [top, bottom] = [0, 1].map((k) => at(i, j + k) * (1 - u) + at(i + 1, j + k) * u);
    return (top * (1 - v) + bottom * v) * 2 - 1;
  };
}

function distance(x, y, { from, to }) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const reach = dx * dx + dy * dy;
  const t =
    reach === 0 ? 0 : Math.min(1, Math.max(0, ((x - from[0]) * dx + (y - from[1]) * dy) / reach));
  return Math.hypot(x - from[0] - dx * t, y - from[1] - dy * t);
}

function bodyHeight(x, y, { bevel, height, points }) {
  let edge = Infinity;
  let inside = false;
  for (const [i, from] of points.entries()) {
    const to = points[(i + 1) % points.length];
    edge = Math.min(edge, distance(x, y, { from, to }));
    if (from[1] > y !== to[1] > y) {
      const crossing = from[0] + ((y - from[1]) * (to[0] - from[0])) / (to[1] - from[1]);
      if (x < crossing) inside = !inside;
    }
  }
  return inside ? height * Math.sqrt(1 - (1 - Math.min(1, edge / bevel)) ** 2) : 0;
}

/** Heights are in coin radii. The struck design sits on a hammered flan, and worn areas lose it. */
function sculpt({ center, clip = Infinity, radius, seed, strokes, wear }) {
  const grain = noise(seed);
  const wobble = (4 * radius * wear) / 334;
  return (u, v) => {
    const x = center[0] + radius * u + grain(u * 7, v * 7) * wobble;
    const y = center[1] - radius * v + grain(u * 7 + 31, v * 7) * wobble;
    let swell = 0;
    let design = 0;
    const struck = Math.hypot(x - center[0], y - center[1]) < clip + 10 ? strokes : [];
    for (const stroke of struck) {
      if (stroke.points) {
        swell = Math.max(swell, bodyHeight(x, y, stroke));
        continue;
      }
      const near = distance(x, y, stroke);
      if (near < stroke.width)
        design = Math.max(design, stroke.height * (1 - fade(0.15, 1, near / stroke.width)));
    }
    const left = 1 - wear * (1 - fade(-0.5, 0.1, grain(u * 1.9 + 5, v * 1.9 + 9)));
    return (
      0.026 * (design + swell) * left +
      0.055 * wear * grain(u * 2.2 + 17, v * 2.2) +
      0.006 * wear * grain(u * 8, v * 8 + 3)
    );
  };
}

async function bake(face) {
  const { name } = face;
  const height = sculpt(face);
  const positions = new Float32Array(GRID * GRID * 3);
  const at = (i) => ((2 * i) / (GRID - 1) - 1) * HALF;
  for (let j = 0; j < GRID; j += 1)
    for (let i = 0; i < GRID; i += 1)
      positions.set([at(i), at(j), height(at(i), at(j))], (j * GRID + i) * 3);
  const faces = (GRID - 1) ** 2;
  const vertices = new Int32Array(faces * 4);
  const uvs = new Float32Array(faces * 8);
  for (let quad = 0; quad < faces; quad += 1) {
    const [i, j] = [quad % (GRID - 1), Math.floor(quad / (GRID - 1))];
    const corners = [
      [i, j],
      [i + 1, j],
      [i + 1, j + 1],
      [i, j + 1],
    ];
    vertices.set(
      corners.map(([a, b]) => b * GRID + a),
      quad * 4,
    );
    uvs.set(
      corners.flatMap(([a, b]) => [a / (GRID - 1), b / (GRID - 1)]),
      quad * 8,
    );
  }
  const object = D.objects.new(name, D.meshes.new(name));
  C.scene.collection.objects.link(object);
  await bulk.mesh_upload({
    object: name,
    positions,
    face_vertices: vertices,
    face_sizes: new Int32Array(faces).fill(4),
    uvs,
    smooth: true,
  });
  const material = D.materials.new(name);
  material.use_nodes = true;
  object.data.materials.append(material);
  const target = material.node_tree.nodes.new("ShaderNodeTexImage");
  material.node_tree.nodes.active = target;
  for (const other of C.scene.objects) other.select_set(other.name === name);
  C.view_layer.objects.active = object;
  const maps = {};
  for (const type of ["NORMAL", "AO"]) {
    const image = D.images.new(`${name}-${type}`, PIXELS, PIXELS, { float_buffer: true });
    image.colorspace_settings.name = "Non-Color";
    target.image = image;
    bpy.ops.object.bake({ type, margin: 0, normal_space: "OBJECT" });
    maps[type] = new Float32Array(PIXELS * PIXELS * 4);
    image.pixels.foreach_get(maps[type]);
  }
  object.hide_render = true;
  return maps;
}

await ba.session.reset({ width: PIXELS, height: PIXELS, fps: 24 });
C.scene.render.engine = "CYCLES";
C.scene.cycles.device = "CPU";
C.scene.cycles.samples = 24;
C.scene.world ??= D.worlds.new("World");
C.scene.world.light_settings.distance = 0.12;

/** Red and green hold the slope toward the model's x and z. Blue holds the ambient occlusion. */
const sheet = D.images.new("coin-relief", PIXELS * 2, PIXELS * 2);
sheet.colorspace_settings.name = "Non-Color";
const pixels = new Float32Array(PIXELS * PIXELS * 16);
for (let i = 0; i < pixels.length; i += 4) pixels.set([128 / 255, 128 / 255, 1, 1], i);
const coded = (slope) => (128 + 127 * Math.max(-1, Math.min(1, slope / SLOPE_RANGE))) / 255;
for (const [column, face] of COINS[params.coin].entries()) {
  const { AO: shade, NORMAL: normal } = await bake(face);
  // The second face lies on the underside, where the texture's right is the model's left.
  const side = column === 0 ? 1 : -1;
  for (let j = 0; j < PIXELS; j += 1)
    for (let i = 0; i < PIXELS; i += 1) {
      const from = (j * PIXELS + i) * 4;
      const [x, y, z] = [0, 1, 2].map((k) => normal[from + k] * 2 - 1);
      pixels.set(
        [coded((side * x) / z), coded(-y / z), shade[from], 1],
        ((j + PIXELS) * PIXELS * 2 + column * PIXELS + i) * 4,
      );
    }
}
sheet.pixels.foreach_set(pixels);
sheet.update();
C.scene.render.image_settings.file_format = "PNG";
return ba.image.save({ image: sheet.name, path: params.path, raw: true });
