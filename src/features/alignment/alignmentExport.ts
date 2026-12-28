import { downloadText } from '../../lib/download';

export function downloadTextResult(content: string, fileName: string) {
  downloadText(content.endsWith('\n') ? content : `${content}\n`, fileName);
}

export async function downloadAlignmentPdf(newick: string) {
  const tree = document.querySelector<HTMLElement>('.tree-visualization');
  const resultPanel = tree?.closest('details');
  if (!tree || !newick.trim()) {
    throw new Error('Графическое дерево пока не готово к экспорту.');
  }

  const wasOpen = resultPanel?.open ?? true;
  if (resultPanel) resultPanel.open = true;
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import('html2canvas'),
      import('jspdf'),
    ]);
    const canvas = await html2canvas(tree, {
      backgroundColor: '#ffffff',
      scale: 2,
    });
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'pt',
      format: 'a4',
    });
    const margin = 28;
    const scale = Math.min(
      (pdf.internal.pageSize.getWidth() - margin * 2) / canvas.width,
      (pdf.internal.pageSize.getHeight() - margin * 2) / canvas.height,
    );
    const width = canvas.width * scale;
    const height = canvas.height * scale;
    pdf.addImage(
      canvas.toDataURL('image/png'),
      'PNG',
      (pdf.internal.pageSize.getWidth() - width) / 2,
      (pdf.internal.pageSize.getHeight() - height) / 2,
      width,
      height,
    );
    pdf.save('phylogenetic-tree.pdf');
  } finally {
    if (resultPanel) resultPanel.open = wasOpen;
  }
}

export async function downloadAlignmentWord(alignment: string, tree: string) {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } =
    await import('docx');
  const wordDocument = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: 'Результаты выравнивания',
            heading: HeadingLevel.TITLE,
          }),
          new Paragraph({
            text: 'Выравнивание последовательностей (FASTA)',
            heading: HeadingLevel.HEADING_1,
          }),
          ...alignment
            .trim()
            .split(/\r?\n/)
            .map(
              (line) =>
                new Paragraph({
                  children: [new TextRun({ text: line, font: 'Courier New' })],
                }),
            ),
          new Paragraph({
            text: 'Филогенетическое дерево (Newick)',
            heading: HeadingLevel.HEADING_1,
          }),
          new Paragraph({
            children: [new TextRun({ text: tree.trim(), font: 'Courier New' })],
          }),
        ],
      },
    ],
  });
  const blob = await Packer.toBlob(wordDocument);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'alignment-results.docx';
  link.click();
  URL.revokeObjectURL(url);
}
