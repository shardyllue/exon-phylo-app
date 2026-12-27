export interface SearchInput {
  organism: string;
  gene: string;
  limit: number;
}

export function parseSearchInput(text: string): SearchInput[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const parts = line.split(/\s+/);
      const countText = /^\d+$/.test(parts.at(-1) ?? '')
        ? parts.pop()
        : undefined;
      const gene = parts.pop();
      if (parts.length < 2 || !gene) {
        throw new Error(
          `Строка ${index + 1}: ожидается «научное название гена [количество]».`,
        );
      }

      const limit = countText === undefined ? 1 : Number(countText);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new Error(
          `Строка ${index + 1}: количество должно быть от 1 до 50.`,
        );
      }

      return { organism: parts.join(' '), gene, limit };
    });
}
