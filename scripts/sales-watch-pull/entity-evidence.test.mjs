import assert from "node:assert/strict"
import {test} from "node:test"
import {validateEntities} from "./entity-evidence.mjs"

test("extracts the article subject and its department using quoted evidence", () => {
  const source = "한양증권은 채권 운용 본부장을 선임했다."
  const result = validateEntities({company:"한양증권",companyEvidence:source,department:"채권운용본부장",departmentEvidence:source},source,"한양증권 채권운용본부 인사")
  assert.equal(result.newsCompany,"한양증권")
  assert.equal(result.newsDepartment,"채권운용본부")
})
test("rejects fabricated quotes and previous employers", () => {
  assert.equal(validateEntities({company:"한양증권",companyEvidence:"한양증권 인사"},"신한은행 인사").newsCompany,"")
  const text = "홍길동은 한양증권 출신이다."
  assert.equal(validateEntities({company:"한양증권",companyEvidence:text},text).newsCompany,"")
})
test("does not turn a general target expression into a customer company", () => {
  const text = "DAXA는 어르신 대상 가상자산 사기 예방 교육을 진행했다."
  assert.equal(validateEntities({company:"대상",companyEvidence:text},text).newsCompany,"")
  assert.equal(validateEntities({company:"DAXA",companyEvidence:text},text).newsCompany,"DAXA")
})
test("rejects another company's department and generic role names", () => {
  const source = "한양증권은 임원을 선임했다. 신한은행 리스크관리부에서 근무했다."
  const base = {company:"한양증권",companyEvidence:"한양증권은 임원을 선임했다.",department:"리스크관리부",departmentEvidence:"신한은행 리스크관리부에서 근무했다."}
  assert.equal(validateEntities(base,source,"금융권 임원 인사").newsDepartment,"")
  assert.equal(validateEntities({...base,department:"본부장"},source,"한양증권 인사").newsDepartment,"")
})

test("rejects executive role names as departments", () => {
 const source="KB증권은 대표이사를 선임했다."
 assert.equal(validateEntities({company:"KB증권",companyEvidence:source,department:"대표이사",departmentEvidence:source},source,"KB증권 인사").newsDepartment,"")
})
