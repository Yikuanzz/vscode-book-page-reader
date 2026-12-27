"""Copy the browser runtime and resources from an official pdfjs-dist npm tarball."""

import argparse
import json
import shutil
import tarfile
from pathlib import Path, PurePosixPath

DESTINATION = Path(__file__).resolve().parent / "epub-overlay" / "media" / "pdfjs"
RESOURCE_DIRS = {"cmaps", "iccs", "standard_fonts", "wasm"}
RESOURCE_TYPES = {".bcmap", ".bin", ".icc", ".icm", ".js", ".json", ".mjs", ".otf", ".pfb", ".ttf", ".txt", ".wasm"}
MODULES = ("pdf", "pdf.worker")


def copy_member(archive, member, destination):
    if not member.isfile():
        raise ValueError(f"Expected a regular tar member: {member.name}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with archive.extractfile(member) as content, destination.open("wb") as output:
        shutil.copyfileobj(content, output)


def stage(tarball, destination):
    output_root = destination.resolve()
    with tarfile.open(tarball, mode="r:gz") as archive:
        manifest = json.load(archive.extractfile("package/package.json"))
        if manifest.get("name") != "pdfjs-dist":
            raise ValueError("Expected a pdfjs-dist npm package")
        selected = {}
        for module in MODULES:
            for name in (
                f"package/legacy/build/{module}.min.mjs",
                f"package/legacy/build/{module}.mjs",
                f"package/build/{module}.min.mjs",
                f"package/build/{module}.mjs",
            ):
                try:
                    selected[PurePosixPath(f"{module}.mjs")] = archive.getmember(name)
                except KeyError:
                    continue
                break
            else:
                raise ValueError(f"Missing PDF.js browser module: {module}")
        selected[PurePosixPath("LICENSE")] = archive.getmember("package/LICENSE")
        for member in archive.getmembers():
            parts = tuple(member.name.split("/"))
            if (
                len(parts) == 3
                and parts[0] == "package"
                and parts[1] in RESOURCE_DIRS
                and parts[2]
                and not any(c in parts[2] for c in '\\:<>|"*?')
                and member.isfile()
            ):
                name = PurePosixPath(parts[2])
                if name.suffix in RESOURCE_TYPES or (not name.suffix and name.name.startswith("LICENSE")):
                    selected[PurePosixPath(*parts[1:])] = member
        for relative, member in selected.items():
            output = destination.joinpath(*relative.parts)
            if not output.resolve().is_relative_to(output_root):
                raise ValueError(f"Resource destination leaves the PDF.js directory: {relative}")
            copy_member(archive, member, output)
    print(f"Staged PDF.js {manifest['version']} ({len(selected)} files) at {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tarball", type=Path)
    parser.add_argument("--destination", type=Path, default=DESTINATION)
    args = parser.parse_args()
    stage(args.tarball, args.destination)
