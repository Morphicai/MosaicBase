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

/** Approved A mark: two unequal upper modules and a wide bottom base. */
export const BRAND_MARK = {
    primary: "#7973E8",
    asset: "mosaic-base-mark.svg",
    smallAsset: "mosaic-base-mark-small.svg",
    viewBox: "0 0 512 512",
    // Exact rounded rectangles from the approved A: 224×224, 144×224,
    // and 384×144. All corners have radius 20; seams are 16; padding is 64.
    // Standard and small icons share this same three-block geometry.
    paths: [
        "M84 64 H268 A20 20 0 0 1 288 84 V268 A20 20 0 0 1 268 288 H84 A20 20 0 0 1 64 268 V84 A20 20 0 0 1 84 64 Z",
        "M324 64 H428 A20 20 0 0 1 448 84 V268 A20 20 0 0 1 428 288 H324 A20 20 0 0 1 304 268 V84 A20 20 0 0 1 324 64 Z",
        "M84 304 H428 A20 20 0 0 1 448 324 V428 A20 20 0 0 1 428 448 H84 A20 20 0 0 1 64 428 V324 A20 20 0 0 1 84 304 Z",
    ],
} as const;
