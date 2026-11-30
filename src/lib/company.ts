// 리포트용 업체(요청 채널) 구분.
// Quote 에 업체 컬럼이 없어 요청자명으로 묶는다. 새 거래처가 생기면 규칙을 추가한다.
const COMPANY_RULES: { label: string; match: RegExp }[] = [
  { label: "김정남 이사", match: /김정남/ },
  { label: "정두용 팀장", match: /정두용/ },
  { label: "이포시스템", match: /이포시스템|채민병/ },
  { label: "원카드시스템", match: /원카드/ },
];

export function companyOf(requesterName: string | null | undefined): string {
  const name = (requesterName || "").trim();
  for (const rule of COMPANY_RULES) {
    if (rule.match.test(name)) return rule.label;
  }
  return name || "미기재";
}
