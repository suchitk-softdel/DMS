# Product images

One photo per product, named by the product SKU: `<SKU>.png` (for example `SC680.png`). The app serves them at
`/products/<SKU>.png`, and `Product.imageUrl` in the database points at that path. A product with no `imageUrl`, or
whose file is missing, shows a grey placeholder icon (`src/components/ui/ProductImage.jsx`).

- The 72 PNGs here are the Fieldpiece models from the Warranty Management System (WMS). The migration
  `dealer-app-backend/prisma/migrations/20261210100000_wms_products` adds those products with their `imageUrl`.
- To add a photo for another product: put `<SKU>.png` in this folder and set that product's `imageUrl` to
  `/products/<SKU>.png`. Keep files small (about 600 × 600 px, under 300 KB).
- **Licence:** these are Fieldpiece's own product photos, taken from fieldpiece.com, for internal demo use only. Get
  Fieldpiece's written permission (or a licensed image set) before any customer-facing or production use.
