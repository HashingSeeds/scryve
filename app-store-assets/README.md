# App Store visual assets

Visual marketing assets for Scryve's Apple App Store product page.

## Upload inventory

| App Store Connect field | Asset | Dimensions | Notes |
| --- | --- | --- | --- |
| Product Page Header (Asset Library) | `product-page-header/product-page-header-3840x1646.png` | 3,840 × 1,646 (21:9) | 8-bit sRGB PNG without alpha; Art Safe Area is 1,646 × 661 centered at `(1097, 493)` |

## Regenerating the Product Page Header PNG

The editable vector source lives at `product-page-header/product-page-header-source.svg` and uses `assets/fonts/Rubik-SemiBold.ttf`.

To re-export an opaque `3840 × 1646` PNG after editing the SVG:

```bash
chromium --headless=new --disable-gpu --window-size=3840,1646 --force-device-scale-factor=1 --hide-scrollbars --virtual-time-budget=3000 --screenshot=/tmp/header-raw.png "file://$(pwd)/app-store-assets/product-page-header/product-page-header-source.svg"
magick /tmp/header-raw.png -background '#000000' -alpha remove -alpha off PNG24:app-store-assets/product-page-header/product-page-header-3840x1646.png
```

## Notes

- Rejected drafts and local scratch exports belong in `working/` (gitignored).
