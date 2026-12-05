// ガントの担当の一覧（GanttAssignee）の人と並び。Jira の担当の一覧と同じく、担当なし、自分、ほかの人（候補の順）の順に並べる
export type AssigneeCandidate = { id: string; name: string };
export type AssigneePerson = { id: string; name: string; left: boolean };
export type AssigneeLabels = {
  unassigned: string;
  // 自分の行の文字（「<名前>（自分）」）
  me: (name: string) => string;
  // 抜けた人の名前（「<名前>（離脱済み）」）
  left: (name: string) => string;
};

// 一覧の人。候補（読めていなければ null）に今の担当が居なければ足す。
// 抜けた人と言えるのは、候補を読めて、その中に居ないときだけ
export function assigneePeople(
  candidates: readonly AssigneeCandidate[] | null,
  current: AssigneeCandidate | null,
): AssigneePerson[] {
  const people = (candidates ?? []).map(({ id, name }) => ({ id, name, left: false }));
  if (current && !people.some(({ id }) => id === current.id)) {
    people.push({ id: current.id, name: current.name, left: candidates !== null });
  }
  return people;
}

// 担当なし（値は ''）、自分、ほかの人の順の選択肢。自分が一覧に居なければ（所属しない管理者など）自分の行は置かない
export function assigneeOptions(
  people: readonly AssigneePerson[],
  meId: string | null,
  labels: AssigneeLabels,
): { value: string; text: string }[] {
  const shown = ({ name, left }: AssigneePerson) => (left ? labels.left(name) : name);
  const me = meId === null ? undefined : people.find(({ id }) => id === meId);
  return [
    { value: '', text: labels.unassigned },
    ...(me === undefined ? [] : [{ value: me.id, text: labels.me(shown(me)) }]),
    ...people.filter(({ id }) => id !== meId).map((person) => ({ value: person.id, text: shown(person) })),
  ];
}
