"""Export a small, offline spelling lookup, with no external packages or network calls."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "training" / "chem-edit" / "resources"
DEST = ROOT / "data" / "chemical-dictionary.json"
SOURCES = {
    "chemicals.jsonl.gz": {
        "name": "EMBL-EBI ChEBI 258",
        "url": "https://www.ebi.ac.uk/chebi/downloads",
        "sha256": "5069f4326e20a8d7d179275283715e1c0ea23db8ed5c0766997f56819b82543b"
    },
    "units.jsonl": {
        "name": "QUDT.org 3.5.5",
        "url": "https://qudt.org/doc/DOC_VOCAB-UNITS.html",
        "sha256": "fd4a00d3110ce810a722f8b8cbc920ffc0bdec134a4631103e8bd5644ed58798"
    }
}
# Permit complete names, never individual fragments of a multi-word name.
# Long IUPAC strings, embedded markup, short acronyms and trade names with
# no recognizable chemical ending are deliberately omitted.
NAME = re.compile(r"[a-z]+(?:-[a-z]+)*(?: [a-z]+(?:-[a-z]+)*){0,2}")
ENDING = re.compile(
    r"(?:ane|ene|yne|yl|ol|ate|ide|ite|one|amine|amide|ether|urea|azole|acid|"
    r"silica|ester|thiophene|nitrile|ketone|phenol|oxide|anion|cation|arene|glycol|"
    r"alcohol|salt|porphyrin|sulfone|aldehyde|furan|pyridine|thiol|benzene|azine|dye|"
    r"methylene blue|polymer|resin)s?$")
COMPONENT = re.compile(r"([1-9]\d?)?((?:[A-Z][a-z]?\d{0,2}){1,15})")
ELEMENT = re.compile(r"([A-Z][a-z]?)(\d*)")
# Avoid treating generic substituents (e.g. R) as elements.
ELEMENTS = set("""H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni
Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd
Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U
Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og""".split())
UNIT = re.compile(r"[A-Za-zμΩ°%]{1,8}[⁻¹²³⁴]*(?:[/·][A-Za-zμΩ°%]{1,8}[⁻¹²³⁴]*){0,3}")


def formula_key(value):
    # Index empirical composition, not the spelling order used by ChEBI.
    # Used for exact span protection only, never as a chemical equivalence test.
    counts = {}
    # ChEBI expresses several common salts as components, e.g. 2Na.O4S.
    for component in value.split("."):
        match = COMPONENT.fullmatch(component)
        if not match:
            return None
        multiple = int(match.group(1) or 1)
        for element, count in ELEMENT.findall(match.group(2)):
            if element not in ELEMENTS or count.startswith("0"):
                return None
            counts[element] = counts.get(element, 0) + multiple * int(count or 1)
    if not 2 <= sum(counts.values()) <= 80:
        return None
    return "".join(k + (str(n) if n != 1 else "") for k,n in sorted(counts.items()))


def generate():
    for file, spec in SOURCES.items():
        if hashlib.sha256((SOURCE / file).read_bytes()).hexdigest() != spec["sha256"]:
            raise ValueError("Review the input snapshot before rebuilding: " + file)
    names, formulae, units = set(), set(), set()
    with gzip.open(SOURCE / "chemicals.jsonl.gz", "rt", encoding="utf-8") as f:
        for row in map(json.loads, f):
            for item in [row["name"], *row["aliases"]]:
                name = item.lower()
                if 6 <= len(name) <= 46 and NAME.fullmatch(name) and ENDING.search(name):
                    names.add(name)
            for formula in row["formulae"]:
                key = formula_key(formula)
                if key:
                    formulae.add(key)
    with (SOURCE / "units.jsonl").open(encoding="utf-8") as f:
        for row in map(json.loads, f):
            for item in row["symbols"]:
                unit = item.replace("µ", "μ").replace("⋅", "·")
                # Do not mark sentence glue in passages such as "2 in each group".
                if unit not in {"a","as","at","in","one","Unknown"} and UNIT.fullmatch(unit):
                    units.add(unit)
    return {
        "sources": SOURCES,
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "changes": "Selected and lowercased names, normalized elemental counts and unit typography. Spelling protection only.",
        "names": sorted(names), "formulae": sorted(formulae), "units": sorted(units)
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the checked-in export without modifying it")
    args = parser.parse_args()
    data = generate()
    encoded = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    if args.check:
        if DEST.read_bytes() != encoded:
            raise ValueError("Out-of-date dictionary")
    else:
        DEST.write_bytes(encoded)
    print({k: len(data[k]) for k in ("names", "formulae", "units")}, len(encoded), "bytes")
