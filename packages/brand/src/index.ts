/** Product identity; a deployer's site configuration takes precedence on their portal. */
export const BRAND_NAME = "Mosaic Base";
export const BRAND_COMPACT_NAME = "Mosaic";
export const BRAND_TAGLINE = {
    "zh-CN": "可自部署的应用平台",
    "en-US": "Self-hosted application platform",
} as const;
export const BRAND_DESCRIPTION = {
    "zh-CN": "可自部署的应用平台，统一身份、权限与服务接入，内置内容管理。",
    "en-US": "A self-hosted application platform with shared identity, permissions, service integration and built-in content management.",
} as const;

/** Approved mark: three coplanar modules above a two-layer base, in solid purple. */
export const BRAND_MARK = {
    primary: "#7973E8",
    asset: "mosaic-base-mark.svg",
    smallAsset: "mosaic-base-mark-small.svg",
    viewBox: "0 0 512 512",
    // Long module, two small modules, then two stacked continuous base layers.
    // Y offsets from the two-layer baseline are lifted by 34 so the five-piece
    // silhouette stays optically centred on the 512 canvas.
    paths: [
        // Top module (long)
        "M243.18 47.78 Q256 40 268.82 47.78 L349.96 97.05 Q356.8 101.2 349.96 105.35 L141.35 232.01 Q132.8 237.2 124.25 232.01 L44.82 183.78 Q32 176 44.82 168.22 Z",
        // Top module (small, right)
        "M368.94 121.03 Q379.2 114.8 389.46 121.03 L469.74 169.77 Q480 176 469.74 182.23 L389.46 230.97 Q379.2 237.2 368.94 230.97 L288.66 182.23 Q278.4 176 288.66 169.77 Z",
        // Middle module (small, left)
        "M245.74 195.83 Q256 189.6 266.26 195.83 L346.54 244.57 Q356.8 250.8 346.54 257.03 L266.26 305.77 Q256 312 245.74 305.77 L165.46 257.03 Q155.2 250.8 165.46 244.57 Z",
        // Base layer (upper)
        "M32 227 Q32 214 43.11 220.75 L240.61 340.66 Q256 350 271.39 340.66 L468.89 220.75 Q480 214 480 227 L480 247 Q480 260 468.89 266.75 L273.1 385.62 Q256 396 238.9 385.62 L43.11 266.75 Q32 260 32 247 Z",
        // Base layer (lower)
        "M32 291 Q32 278 43.11 284.75 L240.61 404.66 Q256 414 271.39 404.66 L468.89 284.75 Q480 278 480 291 L480 311 Q480 324 468.89 330.75 L273.1 449.62 Q256 460 238.9 449.62 L43.11 330.75 Q32 324 32 311 Z",
    ],
    // Wider internal seams for 16–24px; the same three-module / two-layer silhouette.
    smallPaths: [
        "M243.18 47.78 Q256 40 268.82 47.78 L338.76 90.25 Q345.6 94.4 338.76 98.55 L130.15 225.21 Q121.6 230.4 113.05 225.21 L44.82 183.78 Q32 176 44.82 168.22 Z",
        "M380.14 127.83 Q390.4 121.6 400.66 127.83 L469.74 169.77 Q480 176 469.74 182.23 L400.66 224.17 Q390.4 230.4 380.14 224.17 L311.06 182.23 Q300.8 176 311.06 169.77 Z",
        "M245.74 209.43 Q256 203.2 266.26 209.43 L335.34 251.37 Q345.6 257.6 335.34 263.83 L266.26 305.77 Q256 312 245.74 305.77 L176.66 263.83 Q166.4 257.6 176.66 251.37 Z",
        "M32 251 Q32 238 43.11 244.75 L240.61 364.66 Q256 374 271.39 364.66 L468.89 244.75 Q480 238 480 251 L480 271 Q480 284 468.89 290.75 L273.1 409.62 Q256 420 238.9 409.62 L43.11 290.75 Q32 284 32 271 Z",
        "M32 315 Q32 302 43.11 308.75 L240.61 428.66 Q256 438 271.39 428.66 L468.89 308.75 Q480 302 480 315 L480 335 Q480 348 468.89 354.75 L273.1 473.62 Q256 484 238.9 473.62 L43.11 354.75 Q32 348 32 335 Z",
    ],
} as const;
