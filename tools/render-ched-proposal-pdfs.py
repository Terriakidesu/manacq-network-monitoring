from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from docx import Document
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table as DocxTable
from docx.text.paragraph import Paragraph as DocxParagraph
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.lib.utils import ImageReader
from xml.sax.saxutils import escape

ROOT = Path.cwd()
DOCS = ROOT / "docs"
FONT_NORMAL = "CenturyGothic"
FONT_BOLD = "CenturyGothic-Bold"
BLACK = colors.black
WHITE = colors.white
FONT_SIZE = 12
PAGE_WIDTH, PAGE_HEIGHT = A4
LEFT = RIGHT = 0.75 * inch
TOP = 1.65 * inch
BOTTOM = 0.95 * inch
CONTENT_WIDTH = PAGE_WIDTH - LEFT - RIGHT

FILES = {
    2: "Manacq-CHED-Proposal-Status-2-Full-System-Modules.docx",
    4: "Manacq-CHED-Proposal-Status-4-Existing-Tool-Integration.docx",
    5: "Manacq-CHED-Proposal-Status-5-Security-Compliance.docx",
    6: "Manacq-CHED-Proposal-Status-6-NFRs.docx",
    7: "Manacq-CHED-Proposal-Status-7-Technical-Dependencies.docx",
}


def register_fonts():
    fonts = Path(r"C:\Windows\Fonts")
    pdfmetrics.registerFont(TTFont(FONT_NORMAL, str(fonts / "GOTHIC.TTF")))
    pdfmetrics.registerFont(TTFont(FONT_BOLD, str(fonts / "GOTHICB.TTF")))
    pdfmetrics.registerFontFamily(
        FONT_NORMAL,
        normal=FONT_NORMAL,
        bold=FONT_BOLD,
        italic=FONT_NORMAL,
        boldItalic=FONT_BOLD,
    )


def styles_for(status):
    leading = 14.4
    return {
        "author": ParagraphStyle(
            "Author",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            alignment=TA_LEFT,
            spaceAfter=10,
        ),
        "brand": ParagraphStyle(
            "Brand",
            fontName=FONT_BOLD,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            spaceAfter=2,
            keepWithNext=True,
        ),
        "title": ParagraphStyle(
            "Title",
            fontName=FONT_BOLD,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            spaceBefore=1,
            spaceAfter=8,
            keepWithNext=True,
        ),
        "section": ParagraphStyle(
            "Section",
            fontName=FONT_BOLD,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            spaceBefore=3,
            spaceAfter=5,
            keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "Body",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            spaceAfter=7,
            splitLongWords=1,
        ),
        "callout": ParagraphStyle(
            "Callout",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            splitLongWords=1,
        ),
        "reference": ParagraphStyle(
            "Reference",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            spaceBefore=3,
            splitLongWords=1,
        ),
        "verification": ParagraphStyle(
            "Verification",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            splitLongWords=1,
        ),
        "table_header": ParagraphStyle(
            "TableHeader",
            fontName=FONT_BOLD,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=WHITE,
            splitLongWords=1,
        ),
        "table_body": ParagraphStyle(
            "TableBody",
            fontName=FONT_NORMAL,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            splitLongWords=1,
        ),
        "table_first": ParagraphStyle(
            "TableFirst",
            fontName=FONT_BOLD,
            fontSize=FONT_SIZE,
            leading=leading,
            textColor=BLACK,
            splitLongWords=1,
        ),
    }


def rich_text(paragraph):
    output = []
    for run in paragraph.runs:
        value = escape(run.text).replace("\n", "<br/>")
        if run.bold:
            value = f"<b>{value}</b>"
        if run.italic:
            value = f"<i>{value}</i>"
        output.append(value)
    return "".join(output) or escape(paragraph.text)


def make_callout(text, style):
    box = Table([[Paragraph(text, style)]], colWidths=[CONTENT_WIDTH])
    box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), WHITE),
                ("LINEBEFORE", (0, 0), (0, -1), 1, BLACK),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return box


def table_flowable(table, status, styles):
    widths = {
        2: [1.32, 2.57, 2.88],
        4: [1.30, 2.17, 3.30],
        5: [1.17, 2.58, 3.02],
        6: [1.14, 2.82, 2.81],
        7: [1.55, 2.60, 2.62],
    }[status]
    data = []
    for row_index, row in enumerate(table.rows):
        cells = []
        for col_index, cell in enumerate(row.cells):
            text = escape(cell.text).replace("\n", "<br/>")
            style = (
                styles["table_header"]
                if row_index == 0
                else styles["table_first"]
                if col_index == 0
                else styles["table_body"]
            )
            cells.append(Paragraph(text, style))
        data.append(cells)
    result = Table(
        data,
        colWidths=[value * inch for value in widths],
        repeatRows=1,
        hAlign="LEFT",
        splitByRow=1,
    )
    pad = 5
    commands = [
        ("BACKGROUND", (0, 0), (-1, 0), BLACK),
        ("TEXTCOLOR", (0, 0), (-1, 0), WHITE),
        ("BACKGROUND", (0, 1), (-1, -1), WHITE),
        ("GRID", (0, 0), (-1, -1), 0.6, BLACK),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), pad),
        ("BOTTOMPADDING", (0, 0), (-1, -1), pad),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, BLACK),
    ]
    result.setStyle(TableStyle(commands))
    return result


def render_pdf(status, filename):
    source = DOCS / filename
    doc = Document(source)
    if status != 2:
        legacy_prefixes = (
            "Manacq Network Monitoring  |  Proposal Status",
            "CHED PROPOSAL STATUS",
        )
        for paragraph in list(doc.paragraphs):
            is_legacy_date = paragraph.text.startswith("Evidence date:") and (
                "Current state:" in paragraph.text
            )
            if paragraph.text.startswith(legacy_prefixes) or is_legacy_date:
                paragraph._element.getparent().remove(paragraph._element)
    else:
        for paragraph in doc.paragraphs:
            if paragraph.text.startswith("SYSTEM FLOW"):
                if paragraph.runs:
                    paragraph.runs[0].text = "System flow: "
                break
    doc.save(source)
    doc = Document(source)
    styles = styles_for(status)
    output = []
    table_index = 0
    title_text = {
        "Full system modules",
        "Existing tool integration",
        "Security & compliance plan",
        "Non-functional requirements",
        "Technical dependencies",
    }

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            paragraph = DocxParagraph(child, doc._body)
            text = paragraph.text.strip()
            if not text:
                continue
            markup = rich_text(paragraph)
            if text.startswith("Name:"):
                output.append(Paragraph(markup, styles["author"]))
            elif text.startswith("Manacq Network Monitoring"):
                output.append(Paragraph(markup, styles["brand"]))
            elif text in title_text:
                output.append(Paragraph(markup, styles["title"]))
            elif text == "Implemented module map":
                output.append(Paragraph(markup, styles["section"]))
            elif (
                text.startswith("Evidence date:")
                or text.startswith("Planning basis:")
                or text.startswith("System flow")
                or text.startswith("Current integration status:")
                or text.startswith("Evidence boundary:")
                or text.startswith("Integration controls before build:")
                or text.startswith("Procurement and schedule gate:")
                or text.startswith("Compliance statement:")
                or text.startswith("Capacity evidence to collect:")
            ):
                output.append(make_callout(markup, styles["callout"]))
                spacer = 1 if status == 2 and text.startswith("Evidence boundary:") else 5
                output.append(Spacer(1, spacer))
            elif text.startswith("References:"):
                output.append(Paragraph(markup, styles["reference"]))
            elif text.startswith("Automated verification:"):
                output.append(Paragraph(markup, styles["verification"]))
                output.append(Spacer(1, 1))
            else:
                output.append(Paragraph(markup, styles["body"]))
        elif isinstance(child, CT_Tbl):
            table = DocxTable(child, doc._body)
            if table_index != 0:
                raise ValueError(f"Unexpected table in {source.name}")
            output.append(table_flowable(table, status, styles))
            output.append(Spacer(1, 5))
            table_index += 1

    if table_index != 1:
        raise ValueError(f"Expected one content table in {source.name}")

    with ZipFile(source) as archive:
        header_image = ImageReader(BytesIO(archive.read("word/media/image1.png")))
        footer_image = ImageReader(BytesIO(archive.read("word/media/image2.png")))

    def page_branding(canvas, document):
        canvas.saveState()
        header_height = PAGE_WIDTH * 333 / 1873
        footer_height = PAGE_WIDTH * 192 / 1873
        canvas.drawImage(
            header_image,
            0,
            PAGE_HEIGHT - header_height,
            width=PAGE_WIDTH,
            height=header_height,
            mask="auto",
        )
        canvas.drawImage(
            footer_image,
            0,
            0,
            width=PAGE_WIDTH,
            height=footer_height,
            mask="auto",
        )
        canvas.restoreState()

    target = source.with_suffix(".pdf")
    pdf = SimpleDocTemplate(
        str(target),
        pagesize=A4,
        leftMargin=LEFT,
        rightMargin=RIGHT,
        topMargin=TOP,
        bottomMargin=BOTTOM,
        title=f"CHED proposal — Status {status}",
        author="Tristan G. Castillon BSIS 4C",
        subject=(
            "Development proof-of-concept evidence; proposed capabilities and "
            "targets are not presented as live or verified."
        ),
        pageCompression=1,
        allowSplitting=1,
    )
    pdf.build(output, onFirstPage=page_branding, onLaterPages=page_branding)
    print(f"Rendered Status {status}: {target}")


if __name__ == "__main__":
    register_fonts()
    for status, filename in FILES.items():
        render_pdf(status, filename)
