import "server-only"
import { parseCsv } from "@/lib/linkedin-export"

/** Rows of a CSV or Excel file (first sheet), keyed by the header row. */
export async function readSpreadsheet(bytes: Buffer): Promise<Record<string, string>[]> {
  // An .xlsx is a zip file.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return parseCsv(bytes.toString("utf8"))
  const { readSheet } = await import("read-excel-file/node")
  const sheet = await readSheet(bytes)
  const [header, ...body] = sheet.map((row) => row.map((cell) => (cell === null || cell === undefined ? "" : cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell))))
  return body.map((cells) => Object.fromEntries((header ?? []).map((name, index) => [name, cells[index] ?? ""])))
}
