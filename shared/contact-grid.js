export const GRID_COLUMNS = 8;
export const MAX_ROWS = 1000;
export const CELL_WIDTH = 112;
export const CELL_HEIGHT = 128;

export const validPosition = (column, row) => Number.isInteger(column) && Number.isInteger(row)
  && column >= 0 && column < GRID_COLUMNS && row >= 0 && row < MAX_ROWS;

export function firstFreeCell(positions) {
  const occupied = new Set(positions.map(({ column, row }) => `${column}:${row}`));
  for (let row = 0; row < MAX_ROWS; row++) {
    for (let column = 0; column < GRID_COLUMNS; column++) {
      if (!occupied.has(`${column}:${row}`)) return { column, row };
    }
  }
  return null;
}
