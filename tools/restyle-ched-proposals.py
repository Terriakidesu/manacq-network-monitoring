from pathlib import Path
from shutil import copy2
from tempfile import gettempdir
from uuid import uuid4

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from docx.text.paragraph import Paragraph

ROOT = Path.cwd()
DOCS = ROOT / "docs"
FONT = "Century Gothic"
BLACK = "000000"
WHITE = "FFFFFF"
FONT_SIZE = 12

FILES = {
    2: "Manacq-CHED-Proposal-Status-2-Full-System-Modules.docx",
    4: "Manacq-CHED-Proposal-Status-4-Existing-Tool-Integration.docx",
    5: "Manacq-CHED-Proposal-Status-5-Security-Compliance.docx",
    6: "Manacq-CHED-Proposal-Status-6-NFRs.docx",
    7: "Manacq-CHED-Proposal-Status-7-Technical-Dependencies.docx",
}


def set_font(run, size=FONT_SIZE, color=BLACK, bold=None):
    run.font.name = FONT
    run.font.size = Pt(size)
    run.font.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        run.bold = bold
    rpr = run._element.get_or_add_rPr()
    fonts = rpr.rFonts
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.insert(0, fonts)
    for key in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn(f"w:{key}"), FONT)


def set_paragraph(
    paragraph,
    size,
    color=BLACK,
    bold=None,
    before=0,
    after=0,
    line=1.08,
    align=None,
    keep=False,
):
    paragraph.paragraph_format.space_before = Pt(before)
    paragraph.paragraph_format.space_after = Pt(after)
    paragraph.paragraph_format.line_spacing = line
    paragraph.paragraph_format.widow_control = True
    if align is not None:
        paragraph.alignment = align
    if keep:
        paragraph.paragraph_format.keep_with_next = True
    for run in paragraph.runs:
        set_font(run, size, color, bold)


def replace_paragraph(
    paragraph,
    text,
    size,
    color=BLACK,
    bold=False,
    before=0,
    after=0,
    line=1.08,
    align=None,
    keep=False,
):
    paragraph.text = text
    set_paragraph(paragraph, size, color, bold, before, after, line, align, keep)


def insert_after(paragraph, text=""):
    element = OxmlElement("w:p")
    paragraph._p.addnext(element)
    result = Paragraph(element, paragraph._parent)
    if text:
        result.add_run(text)
    return result


def apply_callout(paragraph, fill=WHITE):
    ppr = paragraph._p.get_or_add_pPr()
    for tag in ("w:shd", "w:pBdr"):
        old = ppr.find(qn(tag))
        if old is not None:
            ppr.remove(old)
    shading = OxmlElement("w:shd")
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)
    ppr.append(shading)
    borders = OxmlElement("w:pBdr")
    left = OxmlElement("w:left")
    left.set(qn("w:val"), "single")
    left.set(qn("w:sz"), "18")
    left.set(qn("w:space"), "6")
    left.set(qn("w:color"), BLACK)
    borders.append(left)
    ppr.append(borders)
    paragraph.paragraph_format.left_indent = Pt(7)
    paragraph.paragraph_format.right_indent = Pt(5)
    paragraph.paragraph_format.space_before = Pt(3)
    paragraph.paragraph_format.space_after = Pt(6)
    paragraph.paragraph_format.keep_together = True


def set_cell_margins(cell, top, start, bottom, end):
    tcpr = cell._tc.get_or_add_tcPr()
    margins = tcpr.find(qn("w:tcMar"))
    if margins is None:
        margins = OxmlElement("w:tcMar")
        tcpr.append(margins)
    for edge, value in (
        ("top", top),
        ("start", start),
        ("bottom", bottom),
        ("end", end),
    ):
        node = margins.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            margins.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_cell_shading(cell, fill):
    tcpr = cell._tc.get_or_add_tcPr()
    shading = tcpr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        tcpr.append(shading)
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)


def style_table(table, status, widths, font_size):
    table.autofit = False
    tblpr = table._tbl.tblPr
    tblw = tblpr.find(qn("w:tblW"))
    if tblw is None:
        tblw = OxmlElement("w:tblW")
        tblpr.append(tblw)
    tblw.set(qn("w:w"), str(round(sum(widths) * 1440)))
    tblw.set(qn("w:type"), "dxa")
    layout = tblpr.find(qn("w:tblLayout"))
    if layout is None:
        layout = OxmlElement("w:tblLayout")
        tblpr.append(layout)
    layout.set(qn("w:type"), "fixed")

    borders = tblpr.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tblpr.append(borders)
    else:
        for child in list(borders):
            borders.remove(child)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = OxmlElement(f"w:{edge}")
        node.set(qn("w:val"), "single")
        node.set(qn("w:sz"), "5")
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), BLACK)
        borders.append(node)

    for column, width in zip(table.columns, widths):
        column.width = Inches(width)
    padding = 80
    for row_index, row in enumerate(table.rows):
        trpr = row._tr.get_or_add_trPr()
        if trpr.find(qn("w:cantSplit")) is None:
            trpr.append(OxmlElement("w:cantSplit"))
        if row_index == 0 and trpr.find(qn("w:tblHeader")) is None:
            repeat = OxmlElement("w:tblHeader")
            repeat.set(qn("w:val"), "true")
            trpr.append(repeat)
        for col_index, cell in enumerate(row.cells):
            cell.width = Inches(widths[col_index])
            cell.vertical_alignment = (
                WD_CELL_VERTICAL_ALIGNMENT.CENTER
                if row_index == 0
                else WD_CELL_VERTICAL_ALIGNMENT.TOP
            )
            set_cell_margins(cell, padding, 90, padding, 90)
            set_cell_shading(
                cell,
                BLACK if row_index == 0 else WHITE,
            )
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.space_before = Pt(0)
                paragraph.paragraph_format.space_after = Pt(0)
                paragraph.paragraph_format.line_spacing = 1.06
                paragraph.paragraph_format.widow_control = True
                for run in paragraph.runs:
                    set_font(
                        run,
                        FONT_SIZE,
                        WHITE if row_index == 0 else BLACK,
                        True if row_index == 0 or col_index == 0 else run.bold,
                    )


def set_doc_base(doc):
    for style in doc.styles:
        if not hasattr(style, "font"):
            continue
        style.font.name = FONT
        style.font.size = Pt(FONT_SIZE)
        style.font.color.rgb = RGBColor.from_string(BLACK)
        rpr = style._element.get_or_add_rPr()
        fonts = rpr.rFonts
        if fonts is None:
            fonts = OxmlElement("w:rFonts")
            rpr.insert(0, fonts)
        for key in ("ascii", "hAnsi", "cs", "eastAsia"):
            fonts.set(qn(f"w:{key}"), FONT)
    section = doc.sections[0]
    section.left_margin = Inches(0.75)
    section.right_margin = Inches(0.75)


def create_status7_source(path):
    if path.exists():
        return

    template = Document(DOCS / FILES[4])
    body = template._element.body
    for child in list(body):
        if child.tag != qn("w:sectPr"):
            body.remove(child)

    author = template.add_paragraph("Name: Tristan G. Castillon BSIS 4C")
    author.alignment = WD_ALIGN_PARAGRAPH.LEFT
    template.add_paragraph(
        "Manacq Network Monitoring · CHED proposal · Status 7"
    )
    template.add_paragraph("Technical dependencies")

    planning_basis = template.add_paragraph()
    planning_basis.add_run("Planning basis: ").bold = True
    planning_basis.add_run(
        "30 November 2026 · Development proof of concept; the dependencies below "
        "are conditional prerequisites for a campus pilot, not completed "
        "procurement or approved access."
    )
    apply_callout(planning_basis)

    summary = template.add_paragraph()
    summary.add_run("Technical dependency summary: ").bold = True
    summary.add_run(
        "The repository uses Bun, Elysia, React/Vite and PostgreSQL, with local "
        "probe fixtures. A campus pilot additionally depends on approved network, "
        "hosting and database access. Third-party APIs are optional and are not "
        "required for the baseline monitoring workflow."
    )

    rows = [
        (
            "Campus network and target inventory / Campus IT",
            "Provide an approved device/IP/protocol inventory, test window, routing "
            "and firewall rules, and explicit probe allowlists. The worker must "
            "reach targets from an approved network zone.",
            "Only local fixtures are evidenced. No live campus target list or "
            "network ACL is approved; campus IT access blocks live-device "
            "validation.",
        ),
        (
            "Application and worker host / Infrastructure",
            "Provide an institution-approved VM, server or cloud plan for the "
            "web/API and separate worker. Confirm worker placement, service "
            "packaging, CPU, memory, storage and availability needs.",
            "No production host or hardware has been selected or procured. "
            "Capacity, cost and lead time remain unknown pending a site and "
            "load assessment.",
        ),
        (
            "PostgreSQL and durable storage / DBA",
            "Provision PostgreSQL 16+, database/user access, secure connectivity, "
            "storage quota, backup/restore service, retention policy and an "
            "operations owner.",
            "Development/test databases only. No production database, automated "
            "backup, approved retention schedule or production restore service is "
            "confirmed; these gate a data-bearing pilot.",
        ),
        (
            "Device protocols and credentials / Network + security",
            "Approve reachable TCP/HTTP/DNS targets and, where needed, SNMP "
            "credentials, network ACLs, secure secret delivery and rotation. "
            "Assess SNMPv3 where SNMPv2c is not acceptable.",
            "Only local test fixtures are evidenced; no campus credentials or "
            "secret manager is configured. SNMPv2c requires a trusted management "
            "network; production secrets must not be placed in check definitions.",
        ),
        (
            "External APIs and institutional tools / System owners",
            "Only if separately approved: name the target system and owner; provide "
            "a versioned API/auth contract, purpose and field scope, sandbox tenant, "
            "credentials, rate limits and vendor contact.",
            "No third-party API, system specification, owner approval or credentials "
            "are supplied. This is optional for the baseline pilot; any integration "
            "is blocked until access and approvals are secured.",
        ),
        (
            "DNS, TLS and operations / IT + security",
            "Before production exposure, assign a service hostname, ingress/egress "
            "rules, TLS certificate and renewal owner, secret storage, logging and "
            "alert route, and incident contact.",
            "No production endpoint, certificate or operations service is "
            "configured. Confirm ownership and incident handling before campus or "
            "public production exposure.",
        ),
    ]
    table = template.add_table(rows=1, cols=3)
    for cell, text in zip(
        table.rows[0].cells,
        ("Dependency / accountable owner", "What must be provided", "Current status / bottleneck"),
    ):
        cell.text = text
    for dependency in rows:
        cells = table.add_row().cells
        for cell, text in zip(cells, dependency):
            cell.text = text

    gate = template.add_paragraph()
    gate.add_run("Procurement and schedule gate: ").bold = True
    gate.add_run(
        "Assign an owner to each dependency; confirm site requirements and "
        "compatibility; obtain written approvals, API access and vendor quotes or "
        "lead times before setting milestones or ordering hardware. No cost, "
        "delivery date or external-service commitment is claimed here."
    )
    apply_callout(gate)

    template.core_properties.title = (
        "CHED proposal — Status 7: Technical dependencies"
    )
    template.core_properties.author = "Tristan G. Castillon BSIS 4C"
    template.save(path)
    print(f"Created Status 7 source from the CHMSU letterhead template: {path.name}")


def restyle(status, filename):
    path = DOCS / filename
    doc = Document(path)
    set_doc_base(doc)
    paragraphs = doc.paragraphs
    replace_paragraph(
        paragraphs[0],
        "Name: Tristan G. Castillon BSIS 4C",
        FONT_SIZE,
        BLACK,
        after=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )

    if status == 2:
        replace_paragraph(
            paragraphs[1],
            "Manacq Network Monitoring · CHED proposal · Status 2",
            FONT_SIZE,
            BLACK,
            True,
            after=1,
            keep=True,
        )
        replace_paragraph(
            paragraphs[2],
            "Full system modules",
            FONT_SIZE,
            BLACK,
            True,
            after=5,
            line=1.0,
            keep=True,
        )
        set_paragraph(paragraphs[3], FONT_SIZE, BLACK, after=5)
        apply_callout(paragraphs[3])
        replace_paragraph(
            paragraphs[4],
            "Implemented module map",
            FONT_SIZE,
            BLACK,
            True,
            before=1,
            after=3,
            line=1.0,
            keep=True,
        )
        set_paragraph(paragraphs[5], FONT_SIZE, BLACK, after=4)
        set_paragraph(paragraphs[6], FONT_SIZE, BLACK, before=2, after=5)
        if paragraphs[6].runs:
            set_font(paragraphs[6].runs[0], FONT_SIZE, BLACK, True)
        apply_callout(paragraphs[6])
        set_paragraph(paragraphs[7], FONT_SIZE, BLACK, before=3, after=3)
        if paragraphs[7].runs:
            set_font(paragraphs[7].runs[0], FONT_SIZE, BLACK, True)
        verification = paragraphs[8]
        verification.clear()
        lead = verification.add_run("Automated verification: ")
        body = verification.add_run(
            "24 November 2026 — bun run build passed (typecheck + web build); "
            "bun test: 39 passed, 4 skipped, 0 failed (43 tests across 7 files). "
            "Development tests do not confirm live-device monitoring."
        )
        set_paragraph(paragraphs[8], FONT_SIZE, BLACK, before=1)
        set_font(lead, FONT_SIZE, BLACK, True)
        set_font(body, FONT_SIZE, BLACK, False)
        widths, table_font = [1.32, 2.57, 2.88], FONT_SIZE
        title_text = "Full system modules"
    else:
        title_text = {
            4: "Existing tool integration",
            5: "Security & compliance plan",
            6: "Non-functional requirements",
            7: "Technical dependencies",
        }[status]
        title = next(p for p in doc.paragraphs if p.text == title_text)
        label = next(
            (
                p
                for p in doc.paragraphs
                if p.text.startswith("Manacq Network Monitoring · CHED proposal · Status ")
            ),
            None,
        )
        if label is None:
            label = title.insert_paragraph_before()
        replace_paragraph(
            label,
            f"Manacq Network Monitoring · CHED proposal · Status {status}",
            FONT_SIZE,
            BLACK,
            True,
            after=1,
            keep=True,
        )
        replace_paragraph(
            title,
            title_text,
            FONT_SIZE,
            BLACK,
            True,
            after=5,
            line=1.0,
            keep=True,
        )
        if status == 7:
            context = next(
                p for p in doc.paragraphs if p.text.startswith("Planning basis:")
            )
        else:
            context_text = (
                "Evidence date: 24 November 2026 · Development proof of concept; "
                "not production-deployed or piloted on live campus equipment."
            )
            context = next(
                (p for p in doc.paragraphs if p.text.startswith("Evidence date:")),
                None,
            )
            if context is None:
                context = insert_after(title, context_text)
            else:
                context.text = context_text
        set_paragraph(context, FONT_SIZE, BLACK, after=5)
        apply_callout(context)

        if status == 4:
            status_note = next(
                p for p in doc.paragraphs
                if p.text.startswith("Current integration status:")
            )
            status_note.clear()
            status_label = status_note.add_run("Current integration status: ")
            status_body = status_note.add_run(
                "The web client uses the application's "
                "own versioned JSON endpoints (/api/v1). No ERP, CRM, "
                "student-information system, payment gateway, institutional SSO, "
                "external API adapter, or legacy-database connector is evidenced "
                "in this repository. The rebuild is intentionally independent: "
                "README.md says it does not read or modify legacy files or "
                "databases, and no legacy import is planned. No named external "
                "system, API contract, owner approval, or credentials have been "
                "supplied for this proposal."
            )
            set_paragraph(status_note, FONT_SIZE, BLACK, after=5, line=1.1)
            set_font(status_label, FONT_SIZE, BLACK, True)
            set_font(status_body, FONT_SIZE, BLACK, False)
            controls = next(
                p for p in doc.paragraphs
                if p.text.startswith("Integration controls before build:")
            )
            controls.clear()
            controls_label = controls.add_run("Integration controls before build: ")
            controls_body = controls.add_run(
                "obtain system-owner approval; "
                "name each target system and accountable owner; secure its API "
                "contract and sandbox credentials; confirm purpose and lawful data "
                "fields; prefer TLS plus OAuth2 client credentials or mTLS for "
                "service-to-service traffic; restrict scopes and network paths; "
                "validate schemas; set timeouts, bounded retries and duplicate "
                "protection; log integration outcomes without secrets; test "
                "failure/replay/rollback; document retention and vendor/controller "
                "responsibilities. The current cookie/CSRF API is for the web app "
                "and is not represented as a ready-made partner API."
            )
            set_paragraph(controls, FONT_SIZE, BLACK, before=4, line=1.1)
            set_font(controls_label, FONT_SIZE, BLACK, True)
            set_font(controls_body, FONT_SIZE, BLACK, False)
            apply_callout(controls)
            widths, table_font = [1.30, 2.17, 3.30], FONT_SIZE
        elif status == 5:
            intro = next(
                p for p in doc.paragraphs
                if p.text.startswith("Security controls evidenced")
            )
            set_paragraph(intro, FONT_SIZE, BLACK, after=5, line=1.1)
            compliance = next(
                p for p in doc.paragraphs
                if p.text.startswith("Compliance statement:")
            )
            set_paragraph(compliance, FONT_SIZE, BLACK, before=4, after=3)
            if compliance.runs:
                set_font(compliance.runs[0], FONT_SIZE, BLACK, True)
            apply_callout(compliance)
            references = next(
                p for p in doc.paragraphs if p.text.startswith("References:")
            )
            set_paragraph(references, FONT_SIZE, BLACK, before=2)
            widths, table_font = [1.17, 2.58, 3.02], FONT_SIZE
        elif status == 6:
            intro = next(
                p for p in doc.paragraphs
                if p.text.startswith("The following are proposed pilot")
            )
            set_paragraph(intro, FONT_SIZE, BLACK, after=5, line=1.1)
            capacity = next(
                p for p in doc.paragraphs
                if p.text.startswith("Capacity evidence to collect:")
            )
            set_paragraph(capacity, FONT_SIZE, BLACK, before=4)
            if capacity.runs:
                set_font(capacity.runs[0], FONT_SIZE, BLACK, True)
            apply_callout(capacity)
            widths, table_font = [1.14, 2.82, 2.81], FONT_SIZE
        else:
            summary = next(
                p for p in doc.paragraphs
                if p.text.startswith("Technical dependency summary:")
            )
            set_paragraph(summary, FONT_SIZE, BLACK, after=6, line=1.15)
            if summary.runs:
                set_font(summary.runs[0], FONT_SIZE, BLACK, True)
            gate = next(
                p for p in doc.paragraphs
                if p.text.startswith("Procurement and schedule gate:")
            )
            set_paragraph(gate, FONT_SIZE, BLACK, before=5, line=1.15)
            if gate.runs:
                set_font(gate.runs[0], FONT_SIZE, BLACK, True)
            apply_callout(gate)
            widths, table_font = [1.55, 2.60, 2.62], FONT_SIZE

    style_table(doc.tables[0], status, widths, table_font)
    for paragraph in doc.paragraphs:
        paragraph.paragraph_format.line_spacing = 1.15
        for run in paragraph.runs:
            set_font(run, FONT_SIZE, BLACK, run.bold)
    for table in doc.tables:
        for row_index, row in enumerate(table.rows):
            for cell in row.cells:
                for paragraph in cell.paragraphs:
                    paragraph.paragraph_format.line_spacing = 1.15
                    for run in paragraph.runs:
                        set_font(
                            run,
                            FONT_SIZE,
                            WHITE if row_index == 0 else BLACK,
                            True if row_index == 0 else run.bold,
                        )
    doc.core_properties.title = f"CHED proposal — Status {status}: {title_text}"
    doc.core_properties.subject = (
        "Development proof-of-concept evidence; proposed capabilities and "
        "targets are not presented as live or verified."
    )
    doc.core_properties.author = "Tristan G. Castillon BSIS 4C"
    doc.save(path)
    print(f"Styled Status {status}: {path.name}")


if __name__ == "__main__":
    status7_path = DOCS / FILES[7]
    create_status7_source(status7_path)
    backup = (
        Path(gettempdir())
        / "opencode"
        / f"ched-proposals-before-restyle-{uuid4().hex[:8]}"
    )
    backup.mkdir(parents=True, exist_ok=False)
    for filename in FILES.values():
        source = DOCS / filename
        copy2(source, backup / filename)
        pdf_source = source.with_suffix(".pdf")
        if pdf_source.exists():
            copy2(pdf_source, backup / pdf_source.name)
    print(f"Original DOCX/PDF backups: {backup}")
    for status, filename in FILES.items():
        restyle(status, filename)
