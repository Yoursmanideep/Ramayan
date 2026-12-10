import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

export function downloadTextFile(content: string, filename: string): void {
  const bom = '\uFEFF';
  const blob = new Blob([bom + content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function isDevanagariLine(line: string): boolean {
  return /[\u0900-\u097F]/.test(line) && !/[\u0C00-\u0C7F]/.test(line);
}

export async function downloadDocxFile(params: {
  script: string;
  kandaNameEnglish: string;
  sargaNumber: number;
  filename: string;
}): Promise<void> {
  const { script, kandaNameEnglish, sargaNumber, filename } = params;

  const paragraphs: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Srimad Valmiki Ramayana – ${kandaNameEnglish} · Sarga ${sargaNumber}`,
          bold: true,
          size: 32,
          font: 'Noto Sans Telugu',
        }),
      ],
    }),
  ];

  const blocks = script.split(/\n{2,}/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    const lines = trimmed.split('\n');
    const runs: TextRun[] = [];

    lines.forEach((line, idx) => {
      const useDevanagari = isDevanagariLine(line);
      runs.push(
        new TextRun({
          text: line,
          font: useDevanagari ? 'Noto Sans Devanagari' : 'Noto Sans Telugu',
          size: useDevanagari ? 26 : 24,
          bold:
            /^శ్లోకం \d+/.test(line) ||
            /^(పదచ్ఛేదం|పదార్థం|తాత్పర్యం|అంతరార్థం|సందర్భ వివరణ|ఈ సర్గలోని జీవిత పాఠాలు):/.test(
              line
            ),
          break: idx > 0 ? 1 : 0,
        })
      );
    });

    paragraphs.push(
      new Paragraph({
        spacing: { after: 200, line: 340 },
        children: runs,
      })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
