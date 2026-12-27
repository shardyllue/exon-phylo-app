import { downloadBlob, downloadText } from '../../lib/download';
import type { BedResultItem } from '../search/types';

export async function downloadBedWord(items: BedResultItem[]) {
  const { Document, Packer, Paragraph, Tab, TextRun } = await import('docx');
  const lines = items.flatMap(({ cdsLines }) => cdsLines);
  const document = new Document({
    sections: [
      {
        children: lines.map(
          (line) =>
            new Paragraph({
              children: [
                new TextRun({
                  children: line
                    .split('\t')
                    .flatMap((field, index, fields) => [
                      field,
                      ...(index < fields.length - 1 ? [new Tab()] : []),
                    ]),
                  font: 'Courier New',
                }),
              ],
            }),
        ),
      },
    ],
  });
  downloadBlob(await Packer.toBlob(document), 'bed-results.docx');
}

export function downloadBedText(items: BedResultItem[]) {
  const lines = items.flatMap(({ cdsLines }) => cdsLines);
  downloadText(
    lines.length > 0 ? `${lines.join('\n')}\n` : '',
    'bed-results.txt',
  );
}
