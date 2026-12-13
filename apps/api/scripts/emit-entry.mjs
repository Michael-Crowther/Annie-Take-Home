import { writeFileSync } from "node:fs";

writeFileSync(new URL("../dist/server.js", import.meta.url), 'import "./server.cjs";\n');
