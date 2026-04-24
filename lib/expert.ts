// Returns the public-facing label for an expert. We never show the
// expert's real name to end users — they see the anonymised display
// code (e.g. "IMPPY260099") issued at row creation. The fallbacks
// exist purely for defensive rendering: in production every doctor
// row carries a non-null displayCode (assigned at create time and
// back-filled at server boot).
//
// Usage:
//   <Text>by {expertDisplayLabel(item.doctor)}</Text>
//   <Text>{expertDisplayLabel(expert)}</Text>
export function expertDisplayLabel(d: any): string {
  if (!d) return "Expert";
  if (typeof d.displayCode === "string" && d.displayCode.trim()) return d.displayCode;
  if (typeof d.doctorId === "string" && d.doctorId.trim()) return d.doctorId;
  return "Expert";
}
