type Row = [text: string, label: "RED" | "AMBER" | "GREEN", withheld: boolean];
declare const value: {
  stats: { synthetic: true; splits: Record<string, Record<string, number>> };
  train: Row[];
  test: Row[];
  feedback_seed: Row[];
};
export default value;
