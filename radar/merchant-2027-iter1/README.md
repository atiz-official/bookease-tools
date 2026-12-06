# Isolated merchant preview

Synthetic merchant supply, offers, customer confirmation and attendance for the BookEase 2027–2028 preview. No production bindings, real identity checks, messages or payment calls.

Run `node tests.mjs` (Node with node:sqlite), then `node build.mjs`. The build embeds the HTML/CSS/JS, brand SVG and plan in a standalone Worker ESM. D1 schema is in drizzle/0000_demo.sql. After any source copy, complete the build before packaging that source commit; saved Site versions are immutable for a commit.

Consumer: https://bookease-consumer-2027-iter2.atizinno.chatgpt.site/
Merchant: https://bookease-merchant-radar-2027-iter1.atizinno.chatgpt.site/
The merchant's consumer links preserve scenario, source URL and the shared synthetic API. Consumer adapter is owned in the existing BookEase chat; do not duplicate its interface here.

Company evidence, contract and production gates: atiz-ops/missions/bookease-2027-2028/merchant-radar/. Draft PR25; production release requires Art's separate instruction.
