export function downloadText(text: string, fileName: string) {
  downloadBlob(
    new Blob([text], { type: 'text/plain;charset=utf-8' }),
    fileName,
  );
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
