"""Build the local VS Code EPUB extension as a VSIX without npm."""

import argparse
import json
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

VSIX_NAMESPACE = "http://schemas.microsoft.com/developer/vsx-schema/2011"
CONTENT_TYPES_NAMESPACE = "http://schemas.openxmlformats.org/package/2006/content-types"
CODE_TARGET = "Microsoft.VisualStudio.Code"
CONTENT_TYPES = {
    ".bcmap": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".cjs": "application/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".icc": "application/vnd.iccprofile",
    ".icm": "application/vnd.iccprofile",
    ".js": "application/javascript",
    ".json": "application/json",
    ".md": "text/markdown",
    ".mjs": "application/javascript",
    ".otf": "font/otf",
    ".pfb": "application/octet-stream",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".txt": "text/plain",
    ".wasm": "application/wasm",
}
EXCLUDED_DIRS = {"node_modules", "test", "tests", "__pycache__"}


def make_manifest(package):
    root = ET.Element("PackageManifest", Version="2.0.0", xmlns=VSIX_NAMESPACE)
    metadata = ET.SubElement(root, "Metadata")
    ET.SubElement(
        metadata,
        "Identity",
        Language="en-US",
        Id=package["name"],
        Version=package["version"],
        Publisher=package["publisher"],
    )
    ET.SubElement(metadata, "DisplayName").text = package.get(
        "displayName", package["name"]
    )
    ET.SubElement(
        metadata, "Description", {"xml:space": "preserve"}
    ).text = package.get("description", "")
    ET.SubElement(metadata, "Tags").text = ",".join(package.get("keywords", []))
    ET.SubElement(metadata, "Categories").text = ",".join(package.get("categories", []))
    ET.SubElement(metadata, "GalleryFlags").text = "Public"
    properties = ET.SubElement(metadata, "Properties")
    ET.SubElement(
        properties,
        "Property",
        Id=CODE_TARGET + ".Engine",
        Value=package["engines"]["vscode"],
    )
    installation = ET.SubElement(root, "Installation")
    ET.SubElement(installation, "InstallationTarget", Id=CODE_TARGET)
    ET.SubElement(root, "Dependencies")
    assets = ET.SubElement(root, "Assets")
    ET.SubElement(
        assets,
        "Asset",
        Type=CODE_TARGET + ".Manifest",
        Path="extension/package.json",
        Addressable="true",
    )
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def make_content_types(files):
    root = ET.Element("Types", xmlns=CONTENT_TYPES_NAMESPACE)
    types = {".vsixmanifest": "text/xml"}
    types.update(
        {file.suffix.lower(): CONTENT_TYPES[file.suffix.lower()] for file in files if file.suffix}
    )
    for extension, content_type in sorted(types.items()):
        ET.SubElement(root, "Default", Extension=extension, ContentType=content_type)
    for part_name in files:
        if not part_name.suffix:
            ET.SubElement(root, "Override", PartName="/extension/" + part_name.as_posix(), ContentType="text/plain")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def extension_files(source):
    for path in sorted(source.rglob("*")):
        parts = path.relative_to(source).parts
        if (
            path.is_file()
            and path.name != "check-host.cjs"
            and path.resolve().is_relative_to(source)
            and (
                path.suffix.lower() in CONTENT_TYPES
                or (parts[:2] == ("media", "pdfjs") and not path.suffix and path.name.startswith("LICENSE"))
            )
            and not any(part.startswith(".") or part in EXCLUDED_DIRS for part in parts)
        ):
            yield path


def main():
    source = Path(__file__).resolve().parent
    package = json.loads((source / "package.json").read_text(encoding="utf-8-sig"))
    output_dir = source.parent.parent / "outputs"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        default=output_dir / f"{package['name']}-{package['version']}.vsix",
    )
    output = parser.parse_args().output

    files = list(extension_files(source))
    entry_point = (source / package["main"]).resolve()
    if not entry_point.is_relative_to(source) or entry_point not in files:
        parser.error(f"Missing extension entry point: {package['main']}")

    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", make_content_types([file.relative_to(source) for file in files]))
        archive.writestr("extension.vsixmanifest", make_manifest(package))
        for file in files:
            archive.write(file, "extension/" + file.relative_to(source).as_posix())

    with ZipFile(output) as archive:
        invalid_file = archive.testzip()
        if invalid_file:
            raise RuntimeError(f"Invalid VSIX entry: {invalid_file}")
    print(output.resolve())


if __name__ == "__main__":
    main()
