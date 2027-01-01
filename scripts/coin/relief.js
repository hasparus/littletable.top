// Sculpts the faces of a d2 after a historical coin and bakes them for the dice renderer.
// Run scripts/coin/bake.sh, which needs Baku (https://github.com/anomalyco/baku).

/** Vertices along each side of the sculpted sheet, and pixels along each side of its bake. */
const PIXELS = 512;
/** Half the width of an atlas cell, in coin radii. Matches layoutOf in client/src/dice-mesh.ts. */
const HALF = 0.9505;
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

/**
 * Domed limbs along points given as x, y and optionally a radius. Mass blends with its neighbors, a
 * line lies on top of the mass, and a cut is carved out of both. Lengths are in photograph pixels.
 */
const limb = (kind, height, width, points) => {
  const spots = points.map(([x, y, own = width]) => [x, y, own]);
  return [
    {
      height,
      kind,
      segments: (spots.length === 1 ? [spots[0], spots[0]] : spots)
        .slice(1)
        .map((to, i) => ({ from: spots[i], to })),
      widest: Math.max(...spots.map((spot) => spot[2])),
    },
  ];
};
/** Passes through the points on a smooth path. */
const smooth = (width, points) => [
  ...points.slice(1).flatMap((to, i) => {
    const from = points[i];
    const before = points[i - 1] ?? from;
    const after = points[i + 2] ?? to;
    return [0, 1, 2, 3, 4, 5].map((step) => {
      const t = step / 6;
      return [0, 1, 2].map((k) => {
        const [a, b, c, d] = [before, from, to, after].map((point) => point[k] ?? width);
        return (
          0.5 *
          (2 * b +
            (c - a) * t +
            (2 * a - 5 * b + 4 * c - d) * t ** 2 +
            (3 * b - a - 3 * c + d) * t ** 3)
        );
      });
    });
  }),
  points.at(-1),
];
const line = (width, ...points) => limb("line", width * 0.75, width, points);
const curve = (width, ...points) => line(width, ...smooth(width, points));
const cut = (width, ...points) => limb("cut", width * 0.6, width, smooth(width, points));
const mass = (height, ...points) => limb("mass", height, 0, smooth(0, points));
const dot = (x, y, width) => limb("line", width * 0.85, width, [[x, y]]);
const dots = (width, ...points) => points.flatMap(([x, y]) => dot(x, y, width));
const ellipse = ([x, y], [rx, ry], from = 0, to = 360) =>
  Array.from({ length: 49 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / 48) * Math.PI) / 180;
    return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
  });
const arc = (width, ...ring) => line(width, ...ellipse(...ring));

/** Die cutters punched letters from wedges, so each stroke flares toward both ends. */
const wedge = (width, [ax, ay], [bx, by]) =>
  line(
    width,
    [ax, ay, width * 1.3],
    [ax * 0.7 + bx * 0.3, ay * 0.7 + by * 0.3, width * 0.85],
    [ax * 0.3 + bx * 0.7, ay * 0.3 + by * 0.7, width * 0.85],
    [bx, by, width * 1.3],
  );

/** Letters run from one angle to the other, clockwise from the top, with their tops away from the center or toward it. */
function legend(text, [cx, cy], radius, size, from, to, width) {
  const facing = to > from ? 1 : -1;
  return [...text].flatMap((letter, i) => {
    const angle = ((from + (i * (to - from)) / (text.length - 1)) * Math.PI) / 180;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const place = (x, y) => {
      const across = facing * (x - 0.3) * size * 0.85;
      const out = radius + facing * (y - 0.5) * size;
      return [cx + out * s + across * c, cy - out * c + across * s];
    };
    return LETTERS[letter].flatMap(([ax, ay, bx, by]) =>
      wedge(width, place(ax, ay), place(bx, by)),
    );
  });
}

const row = (text, [x, y], step, size, width) =>
  [...text].flatMap((letter, i) =>
    LETTERS[letter].flatMap(([ax, ay, bx, by]) =>
      wedge(
        width,
        [x + i * step + ax * size * 0.75, y - ay * size],
        [x + i * step + bx * size * 0.75, y - by * size],
      ),
    ),
  );

/** A swelling surface that rises from its outline over the bevel. */
const body = (height, bevel, ...points) => ({
  bevel,
  height,
  points: smooth(0, [points.at(-1), ...points, points[0], points[1]])
    .slice(6, -7)
    .filter((_, i) => i % 2 === 0),
});

const cross = [
  ...arc(11, [345, 322], [198, 192]),
  ...curve(10, [326, 128], [334, 300], [330, 512]),
  ...curve(10, [366, 128], [364, 320], [368, 512]),
  ...curve(10, [150, 300], [330, 308], [542, 330]),
  ...curve(10, [150, 342], [340, 348], [540, 372]),
  ...mass(7, [346, 130, 16], [349, 310, 16], [349, 510, 16]),
  ...mass(7, [150, 321, 16], [340, 328, 16], [540, 351, 16]),
  ...curve(11, [384, 222], [430, 218], [460, 250], [452, 300]),
  ...line(9, [386, 290], [450, 302]),
  ...curve(11, [306, 222], [254, 230], [230, 262], [232, 286]),
  ...line(9, [236, 290], [310, 286]),
  ...line(11, [240, 366], [308, 366], [310, 440], [248, 440], [226, 410], [240, 366]),
  ...line(11, [386, 378], [392, 450], [446, 446], [476, 410], [470, 382], [386, 378]),
  ...dots(19, [412, 258], [274, 262], [272, 406], [428, 412]),
  ...legend("PRINCESPOLONIE", [340, 330], 256, 62, 12, 348, 9),
];

const bird = [
  ...arc(14, [326, 342], [158, 180]),
  ...mass(13, [352, 250, 30], [376, 262, 36], [352, 320, 44], [372, 352, 56], [352, 372, 44]),
  ...curve(11, [300, 318], [322, 314], [338, 290], [335, 256], [350, 232], [376, 221], [402, 232]),
  ...curve(11, [402, 232, 12], [424, 244, 10], [446, 258, 5]),
  ...line(8, [446, 260, 4], [408, 268, 9]),
  ...curve(10, [408, 274], [420, 300], [438, 334], [430, 372], [400, 398], [358, 404], [322, 386]),
  ...[
    [322, 190, 350, 222],
    [382, 180, 380, 218],
    [428, 190, 418, 222],
  ].flatMap(([ax, ay, bx, by]) => line(10, [ax, ay, 11], [bx, by, 7])),
  ...dot(374, 258, 14),
  ...cut(8, [360, 240], [392, 246], [394, 270], [372, 278], [354, 266], [360, 240]),
  ...curve(13, [244, 242, 13], [272, 276, 10], [306, 320, 11]),
  ...curve(15, [206, 272, 15], [250, 292, 12], [292, 318, 7]),
  ...[
    [190, 322, 300, 340],
    [188, 356, 302, 350],
    [200, 392, 304, 358],
    [236, 434, 312, 372],
  ].flatMap(([ax, ay, bx, by]) =>
    line(17, [ax, ay, 21], [(ax + bx) / 2, (ay + by) / 2, 16], [bx, by, 6]),
  ),
  ...[
    [354, 300, 350, 322],
    [380, 300, 382, 326],
    [402, 300, 408, 324],
  ].flatMap(([ax, ay, bx, by]) => line(7, [ax, ay, 9], [bx, by, 6])),
  ...dots(10, [346, 348], [374, 340], [386, 360], [360, 372], [412, 370], [398, 346]),
  ...[344, 394].flatMap((x) => [
    ...curve(9, [x, 400], [x + 2, 440], [x - 14, 474]),
    ...line(8, [x + 2, 440], [x + 24, 472]),
    ...line(8, [x + 2, 440], [x + 2, 480]),
  ]),
  ...line(15, [352, 56, 15], [354, 88, 7], [358, 126, 15]),
  ...line(15, [312, 102, 15], [354, 96, 7], [398, 92, 15]),
  ...legend("PRINCESPOLONIE", [325, 340], 256, 62, 24, 336, 9),
];

const ROMA = [396, 373];
const roma = [
  body(
    25,
    80,
    [392, 262],
    [500, 246],
    [520, 262],
    [524, 288],
    [538, 314],
    [562, 332],
    [556, 348],
    [528, 352],
    [532, 366],
    [522, 378],
    [534, 392],
    [522, 406],
    [530, 430],
    [524, 458],
    [496, 474],
    [460, 478],
    [440, 484],
    [380, 480],
    [330, 400],
    [320, 320],
  ),
  body(
    31,
    95,
    [206, 250],
    [222, 200],
    [262, 156],
    [320, 136],
    [400, 134],
    [500, 138],
    [598, 148],
    [562, 176],
    [534, 210],
    [524, 246],
    [470, 252],
    [404, 276],
    [340, 312],
    [310, 372],
    [270, 392],
    [226, 366],
    [202, 310],
  ),
  body(16, 50, [366, 470], [466, 486], [470, 560], [486, 620], [420, 640], [350, 600], [330, 520]),
  ...mass(20, [300, 372, 24], [346, 404, 34], [356, 470, 38], [330, 540, 36], [304, 600, 24]),
  // The visor and its lower edge.
  ...curve(11, [342, 262, 12], [420, 246], [500, 206], [596, 150, 6]),
  ...curve(8, [404, 274], [470, 250], [516, 240], [540, 204], [596, 152, 4]),
  ...cut(9, [418, 288, 4], [470, 264], [520, 262, 6]),
  // The crest rays over the helmet.
  ...curve(8, [352, 148], [342, 190], [346, 244]),
  ...curve(7, [372, 150], [358, 196], [352, 244]),
  ...curve(8, [398, 156], [380, 196], [356, 246]),
  ...curve(7, [452, 154], [404, 190], [362, 244]),
  ...curve(8, [486, 156], [430, 192], [368, 246]),
  // The wing.
  ...curve(11, [138, 176, 5], [180, 204], [240, 214], [300, 212], [328, 246]),
  ...curve(10, [134, 196, 5], [184, 224], [244, 234], [296, 232], [318, 256]),
  ...curve(10, [128, 212, 5], [180, 242], [240, 254], [288, 252], [306, 272]),
  ...curve(8, [236, 270, 5], [262, 274], [290, 284]),
  ...[...Array(7).keys()].flatMap((k) =>
    cut(3, [190 + k * 16, 201 + k * 1.5], [184 + k * 16, 218 + k]),
  ),
  ...arc(10, [306, 306], [24, 25]),
  ...dot(306, 306, 11),
  // The roll of the helmet's neck guard.
  ...curve(9, [168, 268, 4], [196, 290], [206, 336], [240, 376], [300, 386, 6]),
  ...curve(10, [194, 364, 5], [230, 386], [280, 398], [318, 388, 6]),
  ...curve(7, [140, 352, 5], [170, 348], [196, 346, 5]),
  // Hair above the ear and the locks on the neck.
  ...curve(15, [344, 326, 8], [372, 314, 16], [398, 306, 8]),
  ...curve(16, [334, 352, 8], [372, 342, 17], [402, 322, 8]),
  ...curve(13, [362, 372, 6], [388, 378, 13], [414, 368, 6]),
  ...curve(13, [268, 334, 6], [300, 352, 13], [340, 366, 6]),
  ...curve(15, [248, 474, 5], [296, 444, 14], [352, 432, 15], [374, 404, 6]),
  ...curve(16, [250, 526, 5], [290, 498, 15], [350, 500, 16], [384, 466, 6]),
  ...curve(11, [262, 508, 4], [300, 484, 11], [350, 470, 7]),
  ...curve(14, [274, 580, 5], [300, 552, 14], [338, 522, 8]),
  ...curve(15, [226, 642, 5], [236, 606, 15], [290, 582, 7]),
  ...curve(14, [288, 662, 5], [300, 628, 13], [330, 590, 14], [318, 552, 5]),
  ...curve(15, [346, 628, 6], [364, 606, 15], [368, 552, 6]),
  ...curve(11, [332, 642, 6], [350, 668, 10], [382, 694, 5]),
  // The face.
  ...curve(7, [454, 276, 4], [486, 258], [526, 256, 5]),
  ...curve(5, [450, 292, 3], [474, 276], [504, 274, 3]),
  ...curve(5, [454, 296, 3], [474, 304], [498, 300, 3]),
  ...dot(480, 288, 9),
  ...cut(7, [436, 284, 3], [446, 300, 7], [470, 314, 3]),
  ...cut(5, [532, 348, 3], [520, 338, 6], [524, 326, 2]),
  ...cut(4, [494, 380, 3], [514, 379], [534, 379]),
  ...cut(7, [498, 408, 3], [514, 408], [530, 408, 4]),
  ...curve(7, [504, 366, 4], [518, 366], [530, 368, 4]),
  ...curve(7, [506, 394, 4], [520, 392], [532, 392, 4]),
  // The earring.
  ...line(6, [388, 418, 9], [406, 412, 6], [428, 404, 9]),
  ...line(6, [405, 414], [412, 474]),
  ...dot(413, 480, 12),
  // The necklace, its pendants and the edge of the bust.
  ...curve(7, [348, 522], [404, 544], [470, 556]),
  ...curve(7, [352, 540], [406, 560], [472, 572]),
  ...[400, 417, 434, 451, 468].flatMap((x) => line(6, [x, 574, 5], [x + 3, 616, 8])),
  ...curve(13, [376, 616, 8], [430, 646], [494, 674, 8]),
  ...curve(5, [326, 88, 3], [318, 70, 5]),
  ...curve(5, [404, 126, 3], [430, 108], [456, 92, 3]),
  ...curve(5, [470, 118, 3], [490, 104], [508, 90, 3]),
  ...dots(8, [236, 104], [124, 336], [200, 412], [222, 424]),
  ...legend("LMANLI", ROMA, 268, 62, 134, 58, 7),
  ...legend("PROQ", ROMA, 284, 54, 268, 230, 7),
];

/** The horse nearest the viewer comes last, in front of the others. */
const teams = [
  [1392, 176],
  [1346, 192],
  [1298, 206],
].flatMap(([x, y], i) => [
  ...mass(15, [x + 2, 362, 30], [x - 4, 300, 27], [x + 4, y + 40, 20], [x + 8, y + 16, 15]),
  ...mass(17, [x + 6, y + 14, 15], [x + 22, y + 44, 14], [x + 34, y + 66, 10]),
  ...dots(7, [x + 2, y - 6], [x + 14, y + 2], [x + 36, y + 70]),
  ...[0, 1, 2, 3].flatMap((k) => cut(3, [x - 26, 288 + k * 20], [x - 4, 296 + k * 20])),
  ...line(7, [x - 2, 400 - i * 2, 12], [x + 20, 434, 7], [x - 6, 470, 6]),
  ...dot(x + 20, 434, 9),
]);
const forelegs = [1246, 1308, 1360, 1402].flatMap((x) => [
  ...line(8, [x + 2, 396, 13], [x, 448, 7], [x - 2, 512, 7], [x + 10, 532, 9]),
  ...dots(10, [x, 448], [x - 2, 514]),
]);
const hindLegs = [0, 1, 2, 3, 4, 5, 6].flatMap((k) => {
  const [x, y] = [k * 27, k * 4];
  return [
    ...line(
      8,
      [1046 + x, 392, 11],
      [1018 + x, 424 + y, 7],
      [998 + x, 490 + y, 7],
      [1012 + x, 536, 8],
    ),
    ...dots(10, [1018 + x, 424 + y], [998 + x, 490 + y]),
  ];
});

const quadriga = [
  ...teams,
  ...forelegs,
  ...hindLegs,
  ...mass(
    30,
    [996, 324, 30],
    [1040, 334, 42],
    [1110, 350, 43],
    [1180, 358, 46],
    [1226, 346, 46],
    [1236, 330, 38],
  ),
  ...mass(26, [1214, 340, 44], [1220, 284, 34], [1240, 232, 24], [1244, 212, 17]),
  ...mass(27, [1242, 214, 17], [1262, 244, 17], [1284, 272, 11]),
  ...dots(7, [1236, 200], [1250, 198], [1288, 278]),
  ...cut(4, [1204, 250], [1196, 300], [1216, 344], [1250, 350]),
  ...curve(9, [990, 330, 12], [984, 364, 14], [986, 400, 8], [966, 480, 7], [984, 534, 8]),
  ...dots(11, [984, 400], [964, 480]),
  // The chariot.
  body(8, 12, [846, 262], [970, 284], [950, 346], [826, 330]),
  ...curve(13, [846, 252, 9], [892, 276], [936, 286], [984, 272, 8]),
  ...line(11, [822, 334], [952, 350]),
  ...arc(8, [884, 448], [40, 82]),
  ...line(6, [862, 384], [908, 512]),
  ...line(6, [908, 386], [858, 508]),
  ...dot(884, 448, 11),
  // The driver, with a wreath, and the reins.
  ...mass(20, [930, 262, 32], [922, 220, 32], [926, 186, 26]),
  ...mass(18, [954, 148, 20], [960, 132, 21]),
  ...cut(5, [900, 214], [924, 226], [950, 214]),
  ...cut(5, [902, 236], [926, 248], [952, 236]),
  ...cut(5, [906, 192], [926, 202], [946, 190]),
  ...curve(11, [912, 176, 13], [950, 196], [984, 172], [1030, 150, 6]),
  ...curve(9, [986, 178], [996, 214], [984, 262, 7]),
  ...curve(7, [990, 184], [1020, 206], [1110, 222], [1206, 242]),
  ...curve(6, [1010, 206], [1096, 244], [1190, 272]),
  ...curve(6, [1006, 208], [1080, 264], [1140, 306], [1200, 322]),
  // Victory flying with a wreath.
  ...mass(17, [1082, 82, 19], [1084, 72, 18]),
  ...mass(16, [1092, 124, 15], [1136, 120, 20], [1196, 138, 18], [1292, 154, 8]),
  ...curve(9, [1100, 62, 7], [1146, 60, 10], [1212, 56, 5]),
  ...curve(9, [1112, 84, 7], [1156, 78, 10], [1206, 70, 5]),
  ...curve(9, [1146, 106, 7], [1192, 96, 10], [1240, 82, 6]),
  ...curve(8, [1176, 124, 6], [1222, 118, 9], [1268, 118, 5]),
  ...curve(8, [1096, 124], [1068, 140], [1046, 150]),
  ...arc(6, [1030, 142], [20, 13]),
  ...line(8, [872, 546], [1434, 546]),
  ...row("LSVLLAIM", [948, 628], 51, 52, 6),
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
      center: [1152, 375],
      radius: 358,
      lip: 334,
      seed: 5,
      wear: 0.25,
    },
    { name: "roma", strokes: roma, center: ROMA, radius: 358, lip: 334, seed: 11, wear: 0.25 },
  ],
};

const fade = (from, to, value) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function randomOf(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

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

/** How far along the segment the nearest point lies, and how far away it is. */
function nearest(x, y, { from, to }) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const reach = dx * dx + dy * dy;
  const t =
    reach === 0 ? 0 : Math.min(1, Math.max(0, ((x - from[0]) * dx + (y - from[1]) * dy) / reach));
  return [t, Math.hypot(x - from[0] - dx * t, y - from[1] - dy * t)];
}

function bodyHeight(x, y, { bevel, height, points }) {
  let crowd = 0;
  let inside = false;
  for (const [i, from] of points.entries()) {
    const to = points[(i + 1) % points.length];
    crowd += (nearest(x, y, { from, to })[1] + 1e-3) ** -4;
    if (from[1] > y !== to[1] > y) {
      const crossing = from[0] + ((y - from[1]) * (to[0] - from[0])) / (to[1] - from[1]);
      if (x < crossing) inside = !inside;
    }
  }
  // Adding the edges up rounds the creases that the nearest edge alone would leave.
  const edge = crowd ** -0.25;
  return inside ? height * Math.sqrt(1 - (1 - Math.min(1, edge / bevel)) ** 2) : 0;
}

function limbHeight(x, y, { height, segments, widest }) {
  let top = 0;
  for (const segment of segments) {
    const { from, to } = segment;
    if (x < Math.min(from[0], to[0]) - widest || x > Math.max(from[0], to[0]) + widest) continue;
    if (y < Math.min(from[1], to[1]) - widest || y > Math.max(from[1], to[1]) + widest) continue;
    const [t, away] = nearest(x, y, segment);
    const width = from[2] + (to[2] - from[2]) * t;
    if (away < width) top = Math.max(top, height * (width / widest) * (1 - (away / width) ** 2));
  }
  return top;
}

/** The larger height, rounded where both are close. */
function blended(a, b, reach) {
  const near = Math.max(reach - Math.abs(a - b), 0) / reach;
  return Math.max(a, b) + Math.min(a, b, 1) * near * near * reach * 0.25;
}

/** Heights are in coin radii. The struck design sits on a hammered flan, and worn areas lose it. */
function sculpt({ center, radius, lip = 9 * radius, seed, strokes, wear }) {
  const grain = noise(seed);
  const wobble = (4 * radius * wear) / 334;
  const random = randomOf(seed);
  const scratches = Array.from({ length: 90 }, () => {
    const [x, y, angle] = [random() * 2 - 1, random() * 2 - 1, random() * 1.2 - 0.9 + (seed % 3)];
    const reach = 0.05 + 0.3 * random() ** 2;
    const end = [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
    return limb("cut", 0.0004 + 0.001 * random(), 0.0045, [[x, y], end])[0];
  });
  return (u, v) => {
    const x = center[0] + radius * u + grain(u * 7, v * 7) * wobble;
    const y = center[1] - radius * v + grain(u * 7 + 31, v * 7) * wobble;
    const out = Math.hypot(x - center[0], y - center[1]);
    const height = { cut: 0, line: 0, mass: 0 };
    for (const stroke of out < lip ? strokes : []) {
      if (stroke.points) height.mass = blended(height.mass, bodyHeight(x, y, stroke), 3);
      else {
        const raised = limbHeight(x, y, stroke);
        if (raised === 0) continue;
        height[stroke.kind] =
          stroke.kind === "mass"
            ? blended(height.mass, raised, 3)
            : Math.max(height[stroke.kind], raised);
      }
    }
    const struck = (height.line + height.mass - height.cut) / radius;
    const left = 1 - wear * (1 - fade(-0.5, 0.1, grain(u * 1.9 + 5, v * 1.9 + 9)));
    const edge = 0.03 * fade(lip - 12, lip + 8, out + grain(u * 5, v * 5 + 50) * 7);
    return (
      struck * left +
      edge +
      0.075 * wear * grain(u * 2.2 + 17, v * 2.2) +
      (0.002 + 0.008 * wear) * grain(u * 6.1 + v * 5.3, v * 6.1 - u * 5.3) +
      (0.0004 + 0.0014 * wear) * grain(u * 23 - v * 19, v * 23 + u * 19) -
      Math.max(0, ...scratches.map((scratch) => limbHeight(u, v, scratch)))
    );
  };
}

/** Averages each height with its neighbors, along the rows and then along the columns. */
function blurred(heights, reach) {
  let from = heights;
  for (const stride of [1, PIXELS]) {
    const to = new Float32Array(from.length);
    for (let spot = 0; spot < from.length; spot += 1) {
      const along = stride === 1 ? spot % PIXELS : Math.floor(spot / PIXELS);
      let sum = 0;
      for (let step = -reach; step <= reach; step += 1)
        sum += from[spot + (Math.min(PIXELS - 1, Math.max(0, along + step)) - along) * stride];
      to[spot] = sum / (2 * reach + 1);
    }
    from = to;
  }
  return from;
}

/** Silver stays bright where hands rub it and darkens in the hollows, and never evenly. */
function polish(heights, seed) {
  const hollows = [5, 16].map((reach) => blurred(blurred(heights, reach), reach));
  const grain = noise(seed + 40);
  return heights.map((height, spot) => {
    const [u, v] = [(spot % PIXELS) / 70, Math.floor(spot / PIXELS) / 70];
    const stain = 0.1 * grain(u, v) + 0.06 * grain(u * 4, v * 4);
    const raised = hollows.reduce((sum, around) => sum + (height - around[spot]) * 22, 0);
    return Math.min(1, Math.max(0, 0.66 + raised + stain));
  });
}

async function bake(face) {
  const { name, seed } = face;
  const height = sculpt(face);
  const positions = new Float32Array(PIXELS * PIXELS * 3);
  const at = (i) => ((2 * i) / (PIXELS - 1) - 1) * HALF;
  const heights = blurred(
    Float32Array.from({ length: PIXELS * PIXELS }, (_, spot) =>
      height(at(spot % PIXELS), at(Math.floor(spot / PIXELS))),
    ),
    1,
  );
  for (const [spot, up] of heights.entries())
    positions.set([at(spot % PIXELS), at(Math.floor(spot / PIXELS)), up], spot * 3);
  const faces = (PIXELS - 1) ** 2;
  const vertices = new Int32Array(faces * 4);
  const uvs = new Float32Array(faces * 8);
  for (let quad = 0; quad < faces; quad += 1) {
    const [i, j] = [quad % (PIXELS - 1), Math.floor(quad / (PIXELS - 1))];
    const corners = [
      [i, j],
      [i + 1, j],
      [i + 1, j + 1],
      [i, j + 1],
    ];
    vertices.set(
      corners.map(([a, b]) => b * PIXELS + a),
      quad * 4,
    );
    uvs.set(
      corners.flatMap(([a, b]) => [a / (PIXELS - 1), b / (PIXELS - 1)]),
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
  const maps = { polish: polish(heights, seed) };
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

/** Red and green hold the slope toward the model's x and z. Blue holds the polish, darkened where little light reaches. */
const sheet = D.images.new("coin-relief", PIXELS * 2, PIXELS * 2);
sheet.colorspace_settings.name = "Non-Color";
const pixels = new Float32Array(PIXELS * PIXELS * 16);
for (let i = 0; i < pixels.length; i += 4) pixels.set([128 / 255, 128 / 255, 1, 1], i);
const coded = (slope) => (128 + 127 * Math.max(-1, Math.min(1, slope / SLOPE_RANGE))) / 255;
for (const [column, face] of COINS[params.coin].entries()) {
  const { AO: shade, NORMAL: normal, polish: shine } = await bake(face);
  // The second face lies on the underside, where the texture's right is the model's left.
  const side = column === 0 ? 1 : -1;
  for (let j = 0; j < PIXELS; j += 1)
    for (let i = 0; i < PIXELS; i += 1) {
      const from = (j * PIXELS + i) * 4;
      const [x, y, z] = [0, 1, 2].map((k) => normal[from + k] * 2 - 1);
      pixels.set(
        [coded((side * x) / z), coded(-y / z), shade[from] * shine[from / 4], 1],
        ((j + PIXELS) * PIXELS * 2 + column * PIXELS + i) * 4,
      );
    }
}
sheet.pixels.foreach_set(pixels);
sheet.update();
C.scene.render.image_settings.file_format = "PNG";
return ba.image.save({ image: sheet.name, path: params.path, raw: true });
