import assert from "node:assert/strict";
import { test } from "node:test";
import { OFFICIAL_MF_CATALOG, OFFICIAL_MF_GENERATIONS, OFFICIAL_MF_ROLES, officialMfContainer } from "../utils/official-mf-catalog";

test("the official MF catalog matches the public capability and runtime contract", () => {
    const abilities = OFFICIAL_MF_ROLES.flatMap(role => [...OFFICIAL_MF_CATALOG[role].abilities]);
    const id = abilities.map(ability => ability.mosaicId).sort();
    assert.deepEqual(id, [
        "mosaic.auth", "mosaic.commerce.buyer", "mosaic.content.articles", "mosaic.content.dynamic",
        "mosaic.content.entries", "mosaic.http", "mosaic.i18n", "mosaic.locale", "mosaic.navigation",
        "mosaic.shell", "mosaic.site.config", "mosaic.storage",
    ]);
    assert(abilities.every(ability => ability.targets[0] === "browser"));
    assert.deepEqual(abilities.filter(ability => ability.targets.length === 1).map(ability => ability.mosaicId).sort(), [
        "mosaic.commerce.buyer", "mosaic.storage",
    ]);
    const containers = OFFICIAL_MF_GENERATIONS.flatMap(generation => OFFICIAL_MF_ROLES.map(role => officialMfContainer(generation, role)));
    assert.equal(new Set(containers).size, 8);
});
