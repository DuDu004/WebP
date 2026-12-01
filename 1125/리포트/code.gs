/**
 * PC POWER LAB | Google Apps Script + Google Sheets
 * 2026-11-26 기준 제조사 공식 사양을 바탕으로 한 학습용 전력 예산 계산기.
 * 실행 순서: 1) Code.gs/index.html 저장 2) setupProject() 1회 실행 3) testConnection() 4) 웹 앱 배포
 * 실제 전력은 제조사·AIB 보드·설정·부하에 따라 달라지며, 커넥터·품질도 확인해야 합니다.
 */
const APP = {
  PROPERTY_KEY: 'PC_POWER_LAB_SPREADSHEET_ID',
  HISTORY_SHEET: '견적기록',
  VERSION: '9.0.0',
  HISTORY_INITIAL_ID: '1BISBuhJzNZWtjXV3LVIH8FszaEqQg8X_CTJeo4RDqdc',
  SEED_DATE: '2026-11-26',
  SPEC_PROPERTY_KEY: 'WATTMAP_SPEC_SPREADSHEET_ID',
  SPEC_NAME: 'WATTMAP v3 - 컴퓨터 부품 사양 DB',
  SPEC_INITIAL_ID: '1Y9onLtaWCrmEdw53z-dMPxtLmUFtG7Yfot58yMP48ak',
  DELETE_PEPPER_PROPERTY: 'WATTMAP_V9_DELETE_PEPPER'
};

const HISTORY_HEADERS = [
  '조회코드', '저장일시', '견적명', 'CPU 모델', 'GPU 모델', '메인보드', '쿨러',
  'RAM 모델/개수', '저장장치 모델/개수', '팬 모델/개수', '기타 부품',
  'CPU 예산(W)', 'GPU 예산(W)', '메인보드(W)', '쿨러(W)', 'RAM(W)', '저장장치(W)',
  '팬(W)', '기타/추가전력(W)', '총 전력예산(W)', '최소 PSU(W)', '추천 PSU(W)',
  '추가 여유율(%)', 'GPU 제조사 최소 권장(W)', '기준 및 출처', '전체 견적(JSON)',
  '주변기기 구성', 'PC USB 주변기기(W)', '별도 콘센트 주변기기(W)', '예상 콘센트 총 전력(W)', 'PSU 효율(%)',
  '메인보드 모델ID', 'RAM 모델ID', '호환성 경고', '부품사양DB 확인일',
  '메인보드 규격', '추가 PCIe 확장카드 수', '규격추천 근거', 'CPU 상대 등급', 'GPU 상대 등급', '규격DB 확인일',
  '메모리 DDR 규격', '메모리 모듈 용량(GB)', '메모리 총용량(GB)', 'GPU 모니터 안내(추정)',
  '선택 PSU 정격(W)', '선택 PSU 80PLUS 등급', '선택 PSU 규격', '선택 PSU 모듈러 방식',
  '케이스 PSU 지원 규격', 'PSU 전력 예산 대비 부하율(%)', 'PSU 용량 판정', '인증 50% 시험 효율(%)',
  'CPU 모델ID', 'GPU 모델ID', '직접입력 CPU 이름', '직접입력 CPU 전력(W)',
  '직접입력 GPU 이름', '직접입력 GPU 전력(W)', 'CPU 추가 전력(W)', 'GPU 추가 전력(W)',
  '메인보드 분류', '메인보드 상세명', '쿨러 유형', '쿨러 상세명',
  '메모리 상세명', 'RAM 모듈 수', 'NVMe SSD 수', 'SATA SSD 수', 'HDD 수',
  '저장장치 상세명', '케이스 팬 수', '케이스 팬 상세명',
  '기타 부품 상세명', '기타 추가 전력(W)', '주변기기 상세 입력(JSON)',
  'PSU 효율 등급 코드', 'PSU 모듈러 코드', '케이스 지원 규격 코드',
  '견적 작성 상태', '저장 당시 앱 버전', '부품 사양 DB URL', '삭제 관리키 해시(SHA-256)'
];

/** 80 PLUS 115V 내부 비중복 전원 공급 장치 50% 부하 시험의 인증 하한 (효율 = 입력 AC 대비 출력 DC).
 * 시험 전압·부하 지점·개별 제품에 따라 실제 효율은 다름. PSU의 정격 DC 출력에는 이 효율을 곱하지 않음.
 * 공식 참고: https://www.clearesult.com/80plus/80plus-psu-ratings-explained
 */
const PSU_GRADES = {
  standard: {label:'80 PLUS Standard',efficiency:0.80},
  bronze: {label:'80 PLUS Bronze',efficiency:0.85},
  silver: {label:'80 PLUS Silver',efficiency:0.88},
  gold: {label:'80 PLUS Gold',efficiency:0.90},
  platinum: {label:'80 PLUS Platinum',efficiency:0.92},
  titanium: {label:'80 PLUS Titanium',efficiency:0.94},
  ruby: {label:'80 PLUS Ruby',efficiency:0.95}
};
const PSU_FORM_FACTORS = {ATX:'표준형(깊이는 제품별 다름)',SFX:'소형 규격(케이스 장착 지원 확인)',TFX:'슬림형 규격(전용 장착 공간 확인)'};
const PSU_MODULAR = {fixed:'비모듈러',semi:'세미모듈러',full:'풀모듈러'};
const CASE_PSU_SUPPORT = {'unknown':[], 'ATX':['ATX'], 'SFX':['SFX'], 'TFX':['TFX'], 'ATX+SFX':['ATX','SFX']};
function checkPsuChoice_(form,total,minimum,recommended) {
  const output=form.psuWatt;
  if(!output){
    return {level:'pending',text:'파워서플라이 정격 출력을 선택하면 적합성을 비교합니다.',
      loadPercent:0,remainingWatts:0,caseCompatible:null,caseMessage:'PSU 규격을 아직 선택하지 않았습니다.',
      grade:'미선택',efficiencyReferencePercent:0,warning:'PSU 사양 미선택'};
  }
  const loadPercent=Math.round(total/output*1000)/10;
  let level='good',text='선택한 정격 출력이 앱 추천 기준을 충족합니다.';
  if(output<minimum){level='danger';text='선택 정격이 최소 권장 기준보다 낮습니다. 더 높은 정격의 PSU를 검토하세요.';}
  else if(output<recommended){level='warn';text='최소 기준은 충족하지만 권장 여유율에는 부족합니다.';}
  const supported=CASE_PSU_SUPPORT[form.casePsuSupport] || [];
  const caseCompatible=form.casePsuSupport==='unknown'?null:supported.includes(form.psuFormFactor);
  if(caseCompatible===false && level==='good') level='warn';
  const caseMessage=caseCompatible===null?'케이스 PSU 장착 규격을 아직 확인하지 않았습니다.':caseCompatible?'선택한 케이스 지원 규격에 포함됩니다. 길이·장착 브래킷도 확인하세요.':'케이스에 선택한 PSU 규격의 장착 공간이 없을 수 있습니다.';
  return {level:level,text:text,loadPercent:loadPercent,remainingWatts:output-total,
    caseCompatible:caseCompatible,caseMessage:caseMessage,grade:PSU_GRADES[form.psuGrade] ? PSU_GRADES[form.psuGrade].label : '미선택',
    efficiencyReferencePercent:form.psuGrade ? Math.round(form.psuEfficiency*100) : 0,
    warning:'80 PLUS는 AC→DC 변환 효율 인증이지 출력 용량·전압 안정성·품질·전원 커넥터를 보증하는 인증이 아닙니다.'};
}

/** 부품 모델 정보는 별도 Google Sheets의 CPU/GPU/메인보드 규격 탭에서 읽습니다. */
const SPEC_HEADERS = {"CPU":["모델ID","브랜드","모델명","소켓","코어/스레드","공식전력(W)","공식기준","계산예산(W)","지원메모리","참고사항","공식출처URL","확인일","상대성능등급(1-5)"],"GPU":["모델ID","브랜드","모델명","VRAM(GB)","카드전력(W)","공식기준","제조사권장PSU(W)","전원커넥터 참고","참고사항","공식출처URL","확인일","상대성능등급(1-5)"],"메모리":["모델ID","브랜드","모델명(모듈 기준)","DDR규격","모듈용량(GB)","기본키트모듈수","속도(MT/s)","표기전압(V)","추정전력(W/모듈)","특징/주의","공식출처URL","확인일"],"메인보드 규격":["규격ID","규격명","대표 크기","계산용 보드 전력(W)","RAM 슬롯(안내용)","RAM 슬롯 범위","PCIe 슬롯(안내용)","PCIe 슬롯 범위","M.2 슬롯(안내용)","M.2 슬롯 범위","SATA 포트(안내용)","SATA 포트 범위","GPU 외 확장카드 권장수(안내용)","주요 용도","특징","유의사항","근거 URL","확인일"]};
const SPEC_SEED = {"CPU":[["amd-7600x","AMD","Ryzen 5 7600X","AM5","6C / 12T",105,"TDP",142,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-5-7600x.html","2026-11-26",3],["amd-7700x","AMD","Ryzen 7 7700X","AM5","8C / 16T",105,"TDP",142,"DDR5","","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",3],["amd-7800x3d","AMD","Ryzen 7 7800X3D","AM5","8C / 16T",120,"TDP",162,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-7-7800x3d.html","2026-11-26",4],["amd-9600x","AMD","Ryzen 5 9600X","AM5","6C / 12T",65,"TDP",88,"DDR5","","https://www.amd.com/en/partner/articles/ryzen-9000-series-processors.html","2026-11-26",3],["amd-9700x","AMD","Ryzen 7 9700X","AM5","8C / 16T",65,"TDP",88,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9700X.html","2026-11-26",4],["amd-9800x3d","AMD","Ryzen 7 9800X3D","AM5","8C / 16T",120,"TDP",162,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9800x3D.html","2026-11-26",5],["amd-9900x","AMD","Ryzen 9 9900X","AM5","12C / 24T",120,"TDP",162,"DDR5","","https://www.amd.com/en/partner/articles/ryzen-9000-series-processors.html","2026-11-26",4],["amd-9950x","AMD","Ryzen 9 9950X","AM5","16C / 32T",170,"TDP",230,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html","2026-11-26",5],["amd-9950x3d","AMD","Ryzen 9 9950X3D","AM5","16C / 32T",170,"TDP",230,"DDR5","","https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x3d.html","2026-11-26",5],["intel-12400f","Intel","Core i5-12400F","LGA1700","6C / 12T",117,"MTP",117,"DDR4/DDR5","","https://www.intel.com/content/www/us/en/products/sku/134587/intel-core-i5-12400f-processor-18m-cache-up-to-4-40-ghz/specifications.html","2026-11-26",2],["intel-13600k","Intel","Core i5-13600K","LGA1700","14C / 20T",181,"MTP",181,"DDR4/DDR5","","https://www.intel.com/content/www/us/en/products/sku/230493/intel-core-i5-13600k-processor-24m-cache-up-to-5-10-ghz/specifications.html","2026-11-26",3],["intel-14600k","Intel","Core i5-14600K","LGA1700","14C / 20T",181,"MTP",181,"DDR4/DDR5","","https://www.intel.com/content/www/us/en/products/sku/236799/intel-core-i5-processor-14600k-24m-cache-up-to-5-30-ghz/specifications.html","2026-11-26",3],["intel-14700k","Intel","Core i7-14700K","LGA1700","20C / 28T",253,"MTP",253,"DDR4/DDR5","","https://www.intel.com/content/www/us/en/products/sku/236783/intel-core-i7-processor-14700k-33m-cache-up-to-5-60-ghz/specifications.html","2026-11-26",4],["intel-14900k","Intel","Core i9-14900K","LGA1700","24C / 32T",253,"MTP",253,"DDR4/DDR5","","https://www.intel.com/content/www/us/en/products/sku/236773/intel-core-i9-processor-14900k-36m-cache-up-to-6-00-ghz/specifications.html","2026-11-26",5],["intel-245k","Intel","Core Ultra 5 245K","LGA1851","14C / 14T",159,"MTP",159,"DDR5","","https://www.intel.com/content/www/us/en/products/docs/processors/core-ultra/core-ultra-desktop-processors-series-2-brief.html","2026-11-26",3],["intel-265k","Intel","Core Ultra 7 265K","LGA1851","20C / 20T",250,"MTP",250,"DDR5","","https://www.intel.com/content/www/us/en/products/sku/241063/intel-core-ultra-7-processor-265k-30m-cache-up-to-5-50-ghz/specifications.html","2026-11-26",4],["intel-285k","Intel","Core Ultra 9 285K","LGA1851","24C / 24T",250,"MTP",250,"DDR5","","https://www.intel.com/content/www/us/en/products/docs/processors/core-ultra/core-ultra-desktop-processors-series-2-brief.html","2026-11-26",5],["amd-5500","AMD","Ryzen 5 5500","AM4","6C / 12T",65,"TDP",88,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/newsroom/press-releases/2022-3-15-amd-launches-the-ultimate-gaming-processor-brings.html","2026-11-26",1],["amd-5600","AMD","Ryzen 5 5600","AM4","6C / 12T",65,"TDP",88,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/newsroom/press-releases/2022-3-15-amd-launches-the-ultimate-gaming-processor-brings.html","2026-11-26",2],["amd-5600x","AMD","Ryzen 5 5600X","AM4","6C / 12T",65,"TDP",88,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/newsroom/press-releases/2022-3-15-amd-launches-the-ultimate-gaming-processor-brings.html","2026-11-26",2],["amd-5700x","AMD","Ryzen 7 5700X","AM4","8C / 16T",65,"TDP",88,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/newsroom/press-releases/2022-3-15-amd-launches-the-ultimate-gaming-processor-brings.html","2026-11-26",3],["amd-5700x3d","AMD","Ryzen 7 5700X3D","AM4","8C / 16T",105,"TDP",142,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/products/processors/desktops/ryzen/5000-series/amd-ryzen-7-5700x3d.html","2026-11-26",3],["amd-5800x3d","AMD","Ryzen 7 5800X3D","AM4","8C / 16T",105,"TDP",142,"DDR4","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/newsroom/press-releases/2022-3-15-amd-launches-the-ultimate-gaming-processor-brings.html","2026-11-26",4],["amd-7500f","AMD","Ryzen 5 7500F","AM5","6C / 12T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",2],["amd-7600","AMD","Ryzen 5 7600","AM5","6C / 12T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",3],["amd-7700","AMD","Ryzen 7 7700","AM5","8C / 16T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",3],["amd-7900","AMD","Ryzen 9 7900","AM5","12C / 24T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",4],["amd-7900x","AMD","Ryzen 9 7900X","AM5","12C / 24T",170,"TDP",230,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",4],["amd-7950x","AMD","Ryzen 9 7950X","AM5","16C / 32T",170,"TDP",230,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/amd-ryzen-7000-series-desktop-processors.html","2026-11-26",5],["amd-9900x3d","AMD","Ryzen 9 9900X3D","AM5","12C / 24T",120,"TDP",162,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/partner/articles/ryzen-9000-series-processors.html","2026-11-26",5],["amd-8600g","AMD","Ryzen 5 8600G","AM5","6C / 12T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/products/processors/desktops/ryzen/8000-series/amd-ryzen-5-8600g.html","2026-11-26",2],["amd-8700g","AMD","Ryzen 7 8700G","AM5","8C / 16T",65,"TDP",88,"DDR5","AMD TDP ×1.35 예산 추정","https://www.amd.com/en/products/processors/desktops/ryzen/8000-series/amd-ryzen-7-8700g.html","2026-11-26",3],["intel-12100f","Intel","Core i3-12100F","LGA1700","4C / 8T",89,"MTP",89,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",1],["intel-12600k","Intel","Core i5-12600K","LGA1700","10C / 16T",150,"MTP",150,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",3],["intel-12700k","Intel","Core i7-12700K","LGA1700","12C / 20T",190,"MTP",190,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",3],["intel-12900k","Intel","Core i9-12900K","LGA1700","16C / 24T",241,"MTP",241,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",4],["intel-13400f","Intel","Core i5-13400F","LGA1700","10C / 16T",148,"MTP",148,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/sku/230501/intel-core-i513400f-processor-20m-cache-up-to-4-60-ghz/specifications.html","2026-11-26",2],["intel-13500","Intel","Core i5-13500","LGA1700","14C / 20T",154,"MTP",154,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html?productIds=230495%2C96144%2C230580","2026-11-26",3],["intel-13700k","Intel","Core i7-13700K","LGA1700","16C / 24T",253,"MTP",253,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",4],["intel-13900k","Intel","Core i9-13900K","LGA1700","24C / 32T",253,"MTP",253,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",5],["intel-14400f","Intel","Core i5-14400F","LGA1700","10C / 16T",148,"MTP",148,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/sku/236777/intel-core-i5-processor-14400f-20m-cache-up-to-4-70-ghz/specifications.html","2026-11-26",2],["intel-14500","Intel","Core i5-14500","LGA1700","14C / 20T",154,"MTP",154,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",3],["intel-14600kf","Intel","Core i5-14600KF","LGA1700","14C / 20T",181,"MTP",181,"DDR4/DDR5","Intel 최대 터보 전력 기준","https://www.intel.com/content/www/us/en/products/compare.html","2026-11-26",3]],"GPU":[["nv-5050","NVIDIA","GeForce RTX 5050",8,130,"TGP",550,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",1],["nv-5060","NVIDIA","GeForce RTX 5060",8,145,"TGP",550,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",2],["nv-5060ti","NVIDIA","GeForce RTX 5060 Ti 16GB",16,180,"TGP",600,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-5070","NVIDIA","GeForce RTX 5070",12,250,"TGP",650,"16핀 / AIB 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5070-family/","2026-11-26",3],["nv-5070ti","NVIDIA","GeForce RTX 5070 Ti",16,300,"TGP",750,"16핀 / AIB 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5070-family/","2026-11-26",4],["nv-5080","NVIDIA","GeForce RTX 5080",16,360,"TGP",850,"16핀 / AIB 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5080/","2026-11-26",5],["nv-5090","NVIDIA","GeForce RTX 5090",32,575,"TGP",1000,"16핀 / AIB 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5090.html","2026-11-26",5],["nv-4070super","NVIDIA","GeForce RTX 4070 SUPER",12,220,"TGP",650,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",4],["nv-4080super","NVIDIA","GeForce RTX 4080 SUPER",16,320,"TGP",750,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",5],["nv-4090","NVIDIA","GeForce RTX 4090",24,450,"TGP",850,"보드 제조사 확인","","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",5],["amd-9060xt","AMD","Radeon RX 9060 XT 16GB",16,160,"TBP",450,"보드 제조사 확인","","https://www.amd.com/en/products/graphics/desktops/radeon/9000-series/amd-radeon-rx-9060xt.html","2026-11-26",2],["amd-9070","AMD","Radeon RX 9070",16,220,"TBP",650,"보드 제조사 확인","","https://www.amd.com/en/products/graphics/desktops/radeon/9000-series/amd-radeon-rx-9070.html","2026-11-26",4],["amd-9070xt","AMD","Radeon RX 9070 XT",16,304,"TBP",750,"보드 제조사 확인","","https://www.amd.com/en/products/graphics/desktops/radeon/9000-series/amd-radeon-rx-9070XT.html","2026-11-26",4],["amd-7800xt","AMD","Radeon RX 7800 XT",16,263,"TBP",700,"보드 제조사 확인","","https://www.amd.com/en/products/graphics/desktops/radeon/7000-series/amd-radeon-rx-7800-xt.html","2026-11-26",3],["amd-7900xtx","AMD","Radeon RX 7900 XTX",24,355,"TBP",800,"보드 제조사 확인","","https://www.amd.com/en/products/graphics/desktops/radeon/7000-series/amd-radeon-rx-7900xtx.html","2026-11-26",5],["intel-b570","Intel","Arc B570",10,150,"TBP",550,"8핀 · 보드별 확인","550W는 예비 추정치; 보드 제조사 권장 확인","https://www.intel.com/content/www/us/en/products/sku/241600/intel-arc-b570-graphics/specifications.html","2026-11-26",2],["intel-b580","Intel","Arc B580",12,190,"TBP",600,"8핀 · 보드별 확인","","https://www.intel.com/content/www/us/en/products/sku/241598/intel-arc-b580-graphics/specifications.html","2026-11-26",3],["nv-3060","NVIDIA","GeForce RTX 3060 12GB",12,170,"TGP",550,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",2],["nv-3060ti","NVIDIA","GeForce RTX 3060 Ti",8,200,"TGP",600,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-3070","NVIDIA","GeForce RTX 3070",8,220,"TGP",650,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-3070ti","NVIDIA","GeForce RTX 3070 Ti",8,290,"TGP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-3080","NVIDIA","GeForce RTX 3080 10GB",10,320,"TGP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",4],["nv-3090","NVIDIA","GeForce RTX 3090",24,350,"TGP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",5],["nv-4060","NVIDIA","GeForce RTX 4060",8,115,"TGP",550,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",2],["nv-4060ti","NVIDIA","GeForce RTX 4060 Ti 8GB",8,160,"TGP",550,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-4070","NVIDIA","GeForce RTX 4070",12,200,"TGP",650,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["nv-4070ti","NVIDIA","GeForce RTX 4070 Ti",12,285,"TGP",700,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",4],["nv-4070tisuper","NVIDIA","GeForce RTX 4070 Ti SUPER",16,285,"TGP",700,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",4],["nv-4080","NVIDIA","GeForce RTX 4080",16,320,"TGP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",5],["nv-5060ti8","NVIDIA","GeForce RTX 5060 Ti 8GB",8,180,"TGP",600,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.nvidia.com/en-us/geforce/graphics-cards/compare/","2026-11-26",3],["amd-6600","AMD","Radeon RX 6600",8,132,"TBP",450,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",1],["amd-6600xt","AMD","Radeon RX 6600 XT",8,160,"TBP",500,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",2],["amd-6650xt","AMD","Radeon RX 6650 XT",8,180,"TBP",500,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",2],["amd-6700xt","AMD","Radeon RX 6700 XT",12,230,"TBP",650,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",3],["amd-6750xt","AMD","Radeon RX 6750 XT",12,250,"TBP",650,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",3],["amd-6800","AMD","Radeon RX 6800",16,250,"TBP",650,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",4],["amd-6800xt","AMD","Radeon RX 6800 XT",16,300,"TBP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",4],["amd-6950xt","AMD","Radeon RX 6950 XT",16,335,"TBP",850,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",5],["amd-7600","AMD","Radeon RX 7600",8,165,"TBP",550,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",2],["amd-7600xt","AMD","Radeon RX 7600 XT",16,190,"TBP",600,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",3],["amd-7700xt","AMD","Radeon RX 7700 XT",12,245,"TBP",700,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",3],["amd-7900gre","AMD","Radeon RX 7900 GRE",16,260,"TBP",700,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",4],["amd-7900xt","AMD","Radeon RX 7900 XT",20,315,"TBP",750,"제품별 확인","PSU는 참고값. 실제 AIB 제품별 권장량 확인","https://www.amd.com/en/products/specifications/graphics.html","2026-11-26",5],["intel-a380","Intel","Arc A380",6,75,"TBP",0,"제품별 확인","공식 시스템 권장 PSU 미확인: 앱 합산 예산으로 산정","https://www.intel.com/content/www/us/en/ark/products/series/227960/intel-arc-dedicated-graphics-family.html","2026-11-26",1],["intel-a580","Intel","Arc A580",8,185,"TBP",0,"제품별 확인","공식 시스템 권장 PSU 미확인: 앱 합산 예산으로 산정","https://www.intel.com/content/www/us/en/ark/products/series/227960/intel-arc-dedicated-graphics-family.html","2026-11-26",2],["intel-a750","Intel","Arc A750",8,225,"TBP",0,"제품별 확인","공식 시스템 권장 PSU 미확인: 앱 합산 예산으로 산정","https://www.intel.com/content/www/us/en/support/articles/000092523/graphics.html","2026-11-26",2],["intel-a770","Intel","Arc A770 16GB",16,225,"TBP",0,"제품별 확인","공식 시스템 권장 PSU 미확인: 앱 합산 예산으로 산정","https://www.intel.com/content/www/us/en/support/articles/000092523/graphics.html","2026-11-26",3]],"메모리":[["kf-dd5-5600-16","Kingston","FURY Beast DDR5-5600 16GB 모듈","DDR5",16,1,5600,1.25,6,"제조사 제품군·구성 예시. 정확한 SKU별 전압·속도 확인","https://www.kingston.com/en/memory/gaming/kingston-fury-beast-ddr5-memory","2026-11-26"],["kf-dd5-6000-16","Kingston","FURY Beast DDR5-6000 16GB 모듈","DDR5",16,1,6000,1.35,7,"XMP/EXPO 구동 속도·전압은 SKU마다 다름","https://www.kingston.com/en/memory/gaming/kingston-fury-beast-ddr5-memory","2026-11-26"],["kf-dd5-6000-32","Kingston","FURY Beast DDR5-6000 32GB 모듈","DDR5",32,1,6000,1.35,8,"전력은 앱 계산용 추정, 제조사 실측치 아님","https://www.kingston.com/en/memory/gaming/kingston-fury-beast-ddr5-memory","2026-11-26"],["corsair-dd5-6000-16","Corsair","VENGEANCE DDR5-6000 16GB 모듈","DDR5",16,1,6000,1.35,7,"모듈 단위 · 키트 구성에 따라 다름","https://www.corsair.com/us/en/c/memory/ddr5-ram","2026-11-26"],["corsair-dd5-6000-32","Corsair","VENGEANCE DDR5-6000 32GB 모듈","DDR5",32,1,6000,1.35,8,"메모리 모듈 전력은 보수적 추정치","https://www.corsair.com/us/en/c/memory/ddr5-ram","2026-11-26"],["gskill-dd5-6000-16","G.SKILL","Trident Z5 Neo RGB DDR5-6000 16GB 모듈","DDR5",16,1,6000,1.35,8,"RGB 추가 고려한 예산 추정","https://www.gskill.com/products/1/165/390/Trident-Z5-Neo-RGB-DDR5-AMD-EXPO","2026-11-26"],["kf-dd4-3200-16","Kingston","FURY Beast DDR4-3200 16GB 모듈","DDR4",16,1,3200,1.35,4,"DDR4 모듈 · 앱 전력 추정","https://www.kingston.com/en/memory/gaming/kingston-fury-beast-ddr4-memory","2026-11-26"],["corsair-dd4-3200-16","Corsair","VENGEANCE LPX DDR4-3200 16GB 모듈","DDR4",16,1,3200,1.35,4,"DDR4 모듈 · 앱 전력 추정","https://www.corsair.com/us/en/c/memory/ddr4-ram","2026-11-26"]],"메인보드 규격":[["Mini-ITX","Mini-ITX","170 × 170 mm",35,2,"대개 2개",1,"일반적으로 1개 (GPU 사용 시 추가 카드 어려움)",1,"보통 1~3개",2,"대개 2~4개",0,"소형·저소음 PC, 좁은 케이스","확장 카드·슬롯 수 여유가 작음, RAM 2개 구성이 일반적","케이스·GPU 두께·쿨러·M.2 수 모델별 확인","https://www.intel.com/content/www/us/en/gaming/resources/how-to-choose-a-motherboard.html","2026-11-26"],["M-ATX","M-ATX","최대 244 × 244 mm",45,4,"보통 2~4개",3,"보통 2~4개",2,"보통 1~3개",4,"보통 4~6개",1,"합리적인 일반/게이밍 PC","RAM·저장장치·추가 카드 균형, ATX보다 작음","PCIe 레인 공유와 슬롯 간격/팬 헤더 확인","https://www.msi.com/blog/atx-vs-micro-atx-vs-mini-itx-which-motherboard-size-should-you-choose","2026-11-26"],["ATX","ATX","305 × 244 mm",55,4,"보통 4개",5,"대개 3~7개",3,"보통 2~5개",4,"보통 4~8개",2,"저장장치·확장 카드 많은 게이밍/작업 PC","표준 확장성이 높고 추가 확장 수월","케이스 ATX 지원, 실제 M.2/SATA 공유 여부 확인","https://www.intel.com/content/www/us/en/gaming/resources/how-to-choose-a-motherboard.html","2026-11-26"],["E-ATX","E-ATX","길이 약 305mm · 폭 모델별",70,4,"대개 4개 (플랫폼에 따라 8개)",6,"제품별 4~7개",4,"모델별 3~5개 이상",6,"모델별 4~8개 이상",3,"고확장·워크스테이션 계획","상위 모델은 VRM·확장/스토리지 구성에 유리할 수 있음","E-ATX 폭 표준화가 불완전; 더 큰 보드라고 슬롯이 반드시 많지는 않음","https://www.msi.com/blog/how-to-choose-a-motherboard","2026-11-26"]]};

/**
 * 주변기기 계산용 대표값. 모델별 전력 실측값이 아니며, 해상도/주사율은
 * 모니터 선택의 편의용 프로파일이다. 보통 모니터는 AC로 별도 공급한다.
 * usb = PC PSU가 공급하는 전력, ac = 별도 콘센트 전력.
 */
const PERIPHERAL_CATALOG = [
  {type:'monitor',label:'모니터',icon:'▣',options:[
    {id:'mon-fhd60',label:'FHD 24인치 · 60~75Hz',watts:25,power:'ac'},
    {id:'mon-fhd144',label:'FHD 24~27인치 · 144Hz+',watts:36,power:'ac'},
    {id:'mon-qhd60',label:'QHD 27인치 · 60~75Hz',watts:35,power:'ac'},
    {id:'mon-qhd165',label:'QHD 27인치 · 144~180Hz',watts:50,power:'ac'},
    {id:'mon-4k60',label:'4K UHD 27~32인치 · 60Hz',watts:50,power:'ac'},
    {id:'mon-4k144',label:'4K UHD 32인치 · 144Hz+',watts:80,power:'ac'},
    {id:'mon-ultrawide',label:'울트라와이드 QHD 34인치 · 고주사율',watts:70,power:'ac'},
    {id:'mon-usbc',label:'휴대용 USB 전원 모니터 · FHD',watts:15,power:'usb'}
  ]},
  {type:'keyboard',label:'키보드',icon:'⌨',options:[
    {id:'key-basic',label:'유선 일반형',watts:1,power:'usb'},
    {id:'key-rgb',label:'RGB 기계식',watts:4,power:'usb'},
    {id:'key-wireless',label:'무선 수신기',watts:1,power:'usb'}
  ]},
  {type:'mouse',label:'마우스',icon:'◉',options:[
    {id:'mouse-basic',label:'유선 일반형',watts:1,power:'usb'},
    {id:'mouse-rgb',label:'RGB 게이밍',watts:2,power:'usb'},
    {id:'mouse-wireless',label:'무선 수신기',watts:1,power:'usb'}
  ]},
  {type:'audio',label:'오디오',icon:'♫',options:[
    {id:'audio-headset',label:'USB 헤드셋',watts:3,power:'usb'},
    {id:'audio-usbspeaker',label:'USB 스피커',watts:8,power:'usb'},
    {id:'audio-ac',label:'외부 전원 스피커',watts:35,power:'ac'}
  ]},
  {type:'camera',label:'카메라·마이크',icon:'◉',options:[
    {id:'cam-1080',label:'FHD 웹캠',watts:3,power:'usb'},
    {id:'cam-4k',label:'4K 웹캠',watts:6,power:'usb'},
    {id:'mic-usb',label:'USB 마이크',watts:4,power:'usb'}
  ]},
  {type:'external',label:'외장 장치',icon:'▤',options:[
    {id:'ext-ssd',label:'USB 외장 SSD',watts:5,power:'usb'},
    {id:'ext-hdd',label:'USB 외장 HDD',watts:9,power:'usb'},
    {id:'ext-hub',label:'버스파워 USB 허브',watts:4,power:'usb'},
    {id:'ext-hub-ac',label:'별도 전원 USB 허브',watts:30,power:'ac'},
    {id:'ext-capture',label:'USB 캡처 장치',watts:8,power:'usb'}
  ]},
  {type:'other',label:'기타 기기',icon:'✳',options:[
    {id:'other-led',label:'USB LED 조명',watts:6,power:'usb'},
    {id:'other-fan',label:'USB 탁상 팬',watts:5,power:'usb'},
    {id:'other-router',label:'별도 전원 공유기',watts:15,power:'ac'},
    {id:'other-usb',label:'기타 PC 전원 공급 장치 · 직접 W 입력',watts:0,power:'usb',manual:true},
    {id:'other-ac',label:'기타 콘센트 전원 장치 · 직접 W 입력',watts:0,power:'ac',manual:true}
  ]}
];

/** 웹 앱 - HTML 파일명은 확장자 없이 index. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('WATTMAP v9 | 컴퓨터 파워서플라이 계산기')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Google Drive에 이미 있는 '컴퓨터 파워 계산기'를 기록 DB로 연결합니다.
 * 기존 시트1은 원본 그대로 보존하고 새 '견적기록' 탭만 준비합니다.
 * 과거 다른 기록 DB가 이 스크립트에 연결되어 있었다면 조회코드 기준으로 안전하게 복사합니다.
 */
function setupProject() {
  const properties = PropertiesService.getScriptProperties();
  const previousId = properties.getProperty(APP.PROPERTY_KEY);
  const ss = SpreadsheetApp.openById(APP.HISTORY_INITIAL_ID);
  let history = ss.getSheetByName(APP.HISTORY_SHEET);
  if (!history) history = ss.insertSheet(APP.HISTORY_SHEET);
  migrateHistoryHeaders_(history);
  history.setFrozenRows(1);
  history.setColumnWidth(3, 245);
  const specs = setupSpecSpreadsheet_();
  let migrated = 0;
  if (previousId && previousId !== ss.getId()) {
    // 이전 데이터는 삭제하지 않으며, 예전 기록의 조회 코드만 신규 기록 탭에 복사합니다.
    migrated = migratePreviousHistory_(previousId, history);
  }
  properties.setProperty(APP.PROPERTY_KEY, ss.getId());
  Logger.log('견적기록 DB: ' + ss.getUrl() + ' (과거 기록 복사 ' + migrated + '건)');
  Logger.log('부품사양 DB: ' + specs.getUrl());
  return {ok:true, historyUrl:ss.getUrl(), specUrl:specs.getUrl(), migrated:migrated};
}

/** 이전 WATTMAP 기록을 원본 삭제 없이 견적기록으로 복사합니다. */
function migratePreviousHistory_(previousId, dest) {
  const prior = SpreadsheetApp.openById(previousId).getSheetByName(APP.HISTORY_SHEET);
  if (!prior || prior.getLastRow()<=1) return 0;
  const cols=Math.min(prior.getLastColumn(),HISTORY_HEADERS.length);
  const originalHeaders=prior.getRange(1,1,1,cols).getDisplayValues()[0];
  if(originalHeaders.some(function(h,i){return h.trim()!==HISTORY_HEADERS[i]})){
    throw new Error('이전 견적기록의 열 이름이 달라 자동 복사를 중지했습니다. 데이터를 삭제하지 않았습니다.');
  }
  const existing=new Set(dest.getLastRow()>1
    ?dest.getRange(2,1,dest.getLastRow()-1,1).getDisplayValues().map(function(r){return r[0];}):[]);
  const values=prior.getRange(2,1,prior.getLastRow()-1,cols).getValues();
  const toAdd=[];
  values.forEach(function(row){
    const code=String(row[0]||'');
    if(!code || existing.has(code))return;
    const padded=row.concat(Array(HISTORY_HEADERS.length-cols).fill(''));
    toAdd.push(padded);
    existing.add(code);
  });
  for(let i=0;i<toAdd.length;i+=100){
    const batch=toAdd.slice(i,i+100);
    dest.getRange(dest.getLastRow()+1,1,batch.length,HISTORY_HEADERS.length).setValues(batch);
  }
  return toAdd.length;
}

/** 이미 존재하는 시트 사용 시 편집기에서 setExistingSpreadsheetId('ID')로 1회 연결해도 됩니다. */
function setExistingSpreadsheetId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{20,}$/.test(id.trim())) {
    throw new Error('올바른 Google Sheets ID를 입력하세요.');
  }
  const ss = SpreadsheetApp.openById(id.trim());
  PropertiesService.getScriptProperties().setProperty(APP.PROPERTY_KEY, ss.getId());
  Logger.log('연결한 스프레드시트: ' + ss.getUrl());
  return {ok: true, url: ss.getUrl()};
}

/** 두 개의 독립 스프레드시트 실제 연결/조회 점검. 기록은 변경하지 않습니다. */
function testConnection() {
  const historySs=getSpreadsheet_();
  const history=getRequiredSheet_(historySs,APP.HISTORY_SHEET,HISTORY_HEADERS);
  const specSs=getSpecSpreadsheet_();
  const specs=readSpecs_(specSs);
  const report={ok:true,historyUrl:historySs.getUrl(),specUrl:specSs.getUrl(),
    savedBuilds:Math.max(0,history.getLastRow()-1),cpuModels:specs.cpu.length,
    gpuModels:specs.gpu.length,boardFactors:specs.boardFactor.length,
    activeSpecTabs:['CPU','GPU','메인보드 규격'],
    legacySpecTabs:['메인보드','메모리','폼팩터'],
    note:'개별 메모리 모델 자료는 과거 견적 복원에만 사용할 수 있습니다.'};
  Logger.log(JSON.stringify(report));
  return report;
}

function getInitialData() {
  const historySs=getSpreadsheet_();
  getRequiredSheet_(historySs,APP.HISTORY_SHEET,HISTORY_HEADERS);
  const specSs=getSpecSpreadsheet_();
  const specs=readSpecs_(specSs);
  return {ok:true,version:APP.VERSION,catalog:specsToCatalog_(specs),specs:specs,
    peripherals:PERIPHERAL_CATALOG,date:APP.SEED_DATE,
    specSpreadsheetUrl:specSs.getUrl()};
}

/** 서버에서 전력 계산을 다시 수행해 결과 조작을 방지합니다. */
function saveBuild(payload) {
  const ss = getSpreadsheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const history = getRequiredSheet_(ss, APP.HISTORY_SHEET, HISTORY_HEADERS);
    const specs = readSpecs_(getSpecSpreadsheet_());
    const catalog = specsToCatalog_(specs);
    const calculation = calculate_(payload, catalog, specs);
    // 조회용 8자리 코드와 삭제용 8자리 코드는 서로 독립적으로 발급합니다.
    // 스크립트 잠금이 잡힌 상태에서 시트 중복을 확인해 충돌을 방지합니다.
    const id = createShortLookupCode_(history);
    const deletionKey = createDeletionKey_(history, id);
    const date = new Date();
    const p = calculation.form;
    const b = calculation.breakdown;
    const row = [
      id, date, safeForSheet_(p.buildName), safeForSheet_(calculation.cpu.name), safeForSheet_(calculation.gpu.name),
      safeForSheet_(calculation.board ? calculation.board.name : p.boardFactor), safeForSheet_(p.coolerName || p.coolerType),
      safeForSheet_((calculation.memory ? calculation.memory.name : (p.ramName || 'RAM')) + ' ×' + p.ramCount),
      safeForSheet_((p.storageName || '저장장치') + ' / NVMe ' + p.nvmeCount + ', SATA SSD ' + p.sataCount + ', HDD ' + p.hddCount),
      safeForSheet_((p.fanName || '케이스 팬') + ' ×' + p.fanCount), safeForSheet_(p.extraName),
      b.cpu, b.gpu, b.board, b.cooler, b.ram, b.storage, b.fans, b.extra,
      calculation.total, calculation.minimum, calculation.recommended, p.headroom, calculation.makerMinimum,
      safeForSheet_(calculation.sourceNote), JSON.stringify({form: p, result: calculation}),
      safeForSheet_(calculation.peripheralItems.map(function(d){return d.label+' ×'+d.quantity+' '+d.totalW+'W ('+(d.power==='usb'?'PC USB':'별도 콘센트')+')';}).join(' / ')),
      calculation.usbPeripheralW, calculation.acPeripheralW, calculation.wallEstimateW, p.psuGrade?Math.round(p.psuEfficiency*100):'',
      '', p.ramId, safeForSheet_(calculation.compatibility.map(function(x){return x.text;}).join(' / ')), APP.SEED_DATE,
      p.boardFactor, p.expansionCount, safeForSheet_(calculation.boardAdvice.reason), calculation.cpu.tier||0,calculation.gpu.tier||0,APP.SEED_DATE,
      p.ramType, p.ramCapacity, p.ramCapacity*p.ramCount, safeForSheet_(calculation.displayAdvice?.summary || '등급 기반 안내 없음'),
      p.psuWatt, p.psuGrade ? PSU_GRADES[p.psuGrade].label : '미선택', p.psuFormFactor,
      p.psuModular ? PSU_MODULAR[p.psuModular] : '미선택',
      p.casePsuSupport, calculation.psuChoice.loadPercent, safeForSheet_(calculation.psuChoice.text),
      calculation.psuChoice.efficiencyReferencePercent,
      p.cpuId,p.gpuId,safeForSheet_(p.customCpuName),p.customCpuW,
      safeForSheet_(p.customGpuName),p.customGpuW,p.cpuOffset,p.gpuOffset,
      p.boardType,safeForSheet_(p.boardName),p.coolerType,safeForSheet_(p.coolerName),
      safeForSheet_(p.ramName),p.ramCount,p.nvmeCount,p.sataCount,p.hddCount,
      safeForSheet_(p.storageName),p.fanCount,safeForSheet_(p.fanName),
      safeForSheet_(p.extraName),p.extraW,JSON.stringify(p.peripherals),
      p.psuGrade,p.psuModular,p.casePsuSupport,
      calculation.state,APP.VERSION,getSpecSpreadsheet_().getUrl(),hashShortDeletionKey_(deletionKey)
    ];
    if(row.length!==HISTORY_HEADERS.length){
      throw new Error('저장 열 개수 불일치: 기록 '+row.length+'열 / 헤더 '+HISTORY_HEADERS.length+'열');
    }
    history.getRange(history.getLastRow()+1,1,1,row.length).setValues([row]);
    SpreadsheetApp.flush();
    return {ok: true, code: id, deletionKey: deletionKey, savedAt: Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'), result: calculation};
  } finally {
    lock.releaseLock();
  }
}

/** 조회 코드 보유자만 견적을 다시 불러올 수 있음. 전체 견적 목록 제공 API는 없음. */
function loadBuild(code) {
  const entered = String(code || '').trim();
  const lookup = /^[a-z0-9]{8}$/i.test(entered) ? entered.toUpperCase() : entered.toLowerCase();
  if (!/^[A-Z0-9]{8}$/.test(lookup) &&
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(lookup)) {
    throw new Error('조회코드는 영문·숫자 8자리입니다. 이전 발급 UUID 조회코드도 사용할 수 있습니다.');
  }
  enforceReadRateLimit_();
  const ss = getSpreadsheet_();
  const sheet = getRequiredSheet_(ss, APP.HISTORY_SHEET, HISTORY_HEADERS);
  if(sheet.getLastRow()<=1) throw new Error('저장된 견적이 없습니다.');
  const match = sheet.getRange(2,1,sheet.getLastRow()-1,1)
    .createTextFinder(lookup).matchEntireCell(true).findNext();
  if (!match) throw new Error('해당 조회 코드의 견적을 찾지 못했습니다.');
  const data = sheet.getRange(match.getRow(),1,1,HISTORY_HEADERS.length).getValues()[0];
  const parsed = JSON.parse(data[HISTORY_HEADERS.indexOf('전체 견적(JSON)')]);
  if(parsed.form && !parsed.form.boardFactor){
    const map={'asus-x870i':'Mini-ITX','msi-b650m':'M-ATX','msi-x870':'ATX','asrock-x870e-taichi':'E-ATX','msi-b760m-d4':'M-ATX','asus-b760m-d4':'M-ATX','msi-z890i':'Mini-ITX','asus-z890p':'ATX','asus-z890extreme':'E-ATX'};
    parsed.form.boardFactor=map[parsed.form.boardId]||'ATX';
  }
  return {ok:true, code:lookup, savedAt:Utilities.formatDate(new Date(data[1]), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'), form:parsed.form, result:parsed.result};
}

/**
 * 8자리 대문자+숫자 랜덤 코드. UUID 두 개를 SHA-256에 넣어 균등하게 추출합니다.
 * 252/256 리젝션 샘플링으로 36자 알파벳의 modulo bias를 제거합니다.
 * 8자리 공간은 36^8 ≈ 2.8조 조합. 짧아진 만큼 서버 호출 제한을 병행합니다.
 */
function randomAccessCode_() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  while (result.length < 8) {
    const randomBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      Utilities.getUuid() + ':' + Utilities.getUuid(), Utilities.Charset.UTF_8);
    for (let i=0; i<randomBytes.length && result.length<8; i++) {
      const b = randomBytes[i] & 255;
      if (b < 252) result += alphabet.charAt(b % alphabet.length);
    }
  }
  return result;
}

/** 조회코드 중복 검사: v8 이전 UUID 코드도 보존합니다. */
function createShortLookupCode_(sheet) {
  const n = sheet.getLastRow() - 1;
  const existing = n>0 ? new Set(sheet.getRange(2, 1, n, 1)
    .getDisplayValues().map(function(r){return String(r[0]).toUpperCase();})) : new Set();
  for (let i=0; i<30; i++) {
    const code = randomAccessCode_();
    if (!existing.has(code)) return code;
  }
  throw new Error('조회코드를 발급하지 못했습니다. 다시 저장해 주세요.');
}

/** Google Apps Script의 Script Properties에만 보관하는 비밀 해시 키. */
function getDeletionPepper_() {
  const props = PropertiesService.getScriptProperties();
  let pepper = props.getProperty(APP.DELETE_PEPPER_PROPERTY);
  if (!pepper) {
    // 최초 저장은 saveBuild의 스크립트 잠금 상태에서 실행됩니다.
    pepper = Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
    props.setProperty(APP.DELETE_PEPPER_PROPERTY, pepper);
  }
  return pepper;
}

/** 신규 8자리 삭제키: 서버 비밀키를 사용한 HMAC-SHA256만 시트에 저장. */
function hashShortDeletionKey_(key) {
  const signature = Utilities.computeHmacSha256Signature(String(key), getDeletionPepper_());
  return signature.map(function(b){return ('0' + (b & 255).toString(16)).slice(-2);}).join('');
}

/** 8자리 삭제키의 해시 중복도 확인합니다. 관리키 원문은 저장하지 않습니다. */
function createDeletionKey_(sheet, lookupCode) {
  const idx = HISTORY_HEADERS.indexOf('삭제 관리키 해시(SHA-256)') + 1;
  const n = sheet.getLastRow() - 1;
  const existing = n>0 ? new Set(sheet.getRange(2,idx,n,1)
    .getDisplayValues().map(function(r){return String(r[0]).trim().toLowerCase();})) : new Set();
  for (let i=0; i<30; i++) {
    const code = randomAccessCode_();
    if (code !== lookupCode && !existing.has(hashShortDeletionKey_(code))) return code;
  }
  throw new Error('삭제 관리키를 발급하지 못했습니다. 다시 저장해 주세요.');
}

/** 기존 v8 긴 삭제키의 SHA-256 해시: 이미 발급한 키는 계속 사용할 수 있습니다. */
function hashDeletionKey_(key) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(key), Utilities.Charset.UTF_8);
  return bytes.map(function(b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

/**
 * 서버 전체의 짧은 조회/삭제 코드 대입 시도를 제한하는 방어선입니다.
 * 동일 Apps Script 프로젝트의 공개 웹 앱 호출에 공통 적용됩니다.
 * CacheService의 만료/퇴거가 있으므로 이 기능은 최선 노력 방식의 제한입니다.
 */
function useRateLimit_(name, maxCount, windowSeconds) {
  const cache = CacheService.getScriptCache();
  const k = 'WATTMAP_V9_RL_' + name;
  const current = Number(cache.get(k) || 0);
  if (current >= maxCount) throw new Error('접근 요청이 많아 일시적으로 제한되었습니다. 잠시 후 다시 시도해 주세요.');
  cache.put(k, String(current + 1), windowSeconds);
}
function enforceReadRateLimit_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { useRateLimit_('read', 180, 600); }
  finally { lock.releaseLock(); }
}

/**
 * 삭제 관리키만으로 저장된 견적 행을 찾고 삭제합니다.
 * 이전 v8의 긴 삭제키도 조회코드 없이 삭제할 수 있습니다.
 * 로그인 계정이 아니라 '관리키를 알고 있는 사람'을 인증하는 방식입니다.
 */
function deleteBuild(deletionKey) {
  const entered = String(deletionKey || '').trim();
  const short = /^[A-Za-z0-9]{8}$/.test(entered);
  const legacy = /^WM-[0-9a-fA-F]{32}-[0-9a-fA-F]{32}$/.test(entered);
  if (!short && !legacy) {
    throw new Error('8자리 영문·숫자 삭제 관리키를 입력해 주세요. 기존의 긴 관리키도 사용할 수 있습니다.');
  }
  const secret = short ? entered.toUpperCase() : entered;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 무작위 관리키 시도를 늦추기 위한 서버 전체 10분당 최대 40회 제한
    useRateLimit_('delete', 40, 600);
    const sheet = getRequiredSheet_(getSpreadsheet_(), APP.HISTORY_SHEET, HISTORY_HEADERS);
    if (sheet.getLastRow() <= 1) throw new Error('일치하는 삭제 관리키의 견적을 찾지 못했습니다.');
    const hashed = short ? hashShortDeletionKey_(secret) : hashDeletionKey_(secret);
    const hashCol = HISTORY_HEADERS.indexOf('삭제 관리키 해시(SHA-256)') + 1;
    const match = sheet.getRange(2,hashCol,sheet.getLastRow()-1,1)
      .createTextFinder(hashed).matchEntireCell(true).findNext();
    if (!match) throw new Error('일치하는 삭제 관리키의 견적을 찾지 못했습니다.');
    const rowIndex = match.getRow();
    const code = String(sheet.getRange(rowIndex,1).getDisplayValue());
    const deletedName = String(sheet.getRange(rowIndex,3).getDisplayValue() || '견적');
    // deleteRow는 해당 행을 물리적으로 제거하고 뒤 행들을 당깁니다.
    sheet.deleteRow(rowIndex);
    SpreadsheetApp.flush();
    return {ok:true,code:code,deletedName:deletedName};
  } finally {
    lock.releaseLock();
  }
}

function calculate_(raw, catalog, specs) {
  if (!raw || typeof raw !== 'object') throw new Error('견적 입력값을 확인해 주세요.');
  const f = {};
  f.buildName = limitText_(raw.buildName || '나의 PC 견적', 60);
  f.cpuId = limitText_(raw.cpuId || '', 70);
  f.gpuId = limitText_(raw.gpuId || '', 70);
  f.customCpuName = limitText_(raw.customCpuName || '', 100);
  f.customGpuName = limitText_(raw.customGpuName || '', 100);
  f.customCpuW = boundedNumber_(raw.customCpuW || 0, 0, 600, 'CPU 직접 입력 전력');
  f.customGpuW = boundedNumber_(raw.customGpuW || 0, 0, 1000, 'GPU 직접 입력 전력');
  f.boardType = limitText_(raw.boardType || 'standard', 30);
  f.boardId = limitText_(raw.boardId || '', 80);
  f.boardFactor = limitText_(raw.boardFactor || (['Mini-ITX','M-ATX','ATX','E-ATX'].includes(f.boardId) ? f.boardId : ''), 30);
  // 이전 버전의 저장 기록도 불러올 수 있도록 기존 메모리 모델 ID는 읽기 전용 호환 필드로 남깁니다.
  f.ramId = limitText_(raw.ramId || '', 80);
  const legacyRam = (specs.memory||[]).find(function(x){ return x.id === f.ramId; });
  f.ramType = limitText_(raw.ramType || (legacyRam && legacyRam.ram) || '', 6);
  if (f.ramType && !['DDR4','DDR5'].includes(f.ramType)) throw new Error('메모리 규격을 DDR4 또는 DDR5 중 선택해 주세요.');
  f.ramCapacity = boundedNumber_(raw.ramCapacity || (legacyRam && legacyRam.capacity) || 0, 0, 64, '메모리 모듈 용량');
  if (f.ramCapacity && ![8,16,24,32,48,64].includes(f.ramCapacity)) throw new Error('지원하는 메모리 용량을 선택해 주세요.');
  f.expansionCount = boundedNumber_(raw.expansionCount || 0,0,8,'추가 PCIe 카드 수');
  if (!Number.isInteger(f.expansionCount)) throw new Error('추가 PCIe 카드는 정수로 입력하세요.');
  f.coolerType = limitText_(raw.coolerType || '', 30);
  if (!({standard:1,gaming:1,workstation:1})[f.boardType]) f.boardType='standard';
  if (f.coolerType && !({air:1,aio240:1,aio360:1})[f.coolerType]) throw new Error('쿨러 종류가 올바르지 않습니다.');
  ['boardName','coolerName','ramName','storageName','fanName','extraName'].forEach(function(key) {f[key]=limitText_(raw[key] || '', 90);});
  ['ramCount','nvmeCount','sataCount','hddCount','fanCount'].forEach(function(key) {
    f[key] = boundedNumber_(raw[key] || 0, 0, key === 'fanCount' ? 20 : 12, key);
    if (!Number.isInteger(f[key])) throw new Error(key + ' 개수는 정수여야 합니다.');
  });
  f.extraW = boundedNumber_(raw.extraW || 0, 0, 500, '기타 전력');
  f.cpuOffset = boundedNumber_(raw.cpuOffset || 0, 0, 250, 'CPU 추가 전력');
  f.gpuOffset = boundedNumber_(raw.gpuOffset || 0, 0, 250, 'GPU 추가 전력');
  f.headroom = boundedNumber_(raw.headroom === undefined ? 30 : raw.headroom, 20, 50, '여유율');
  if (!Number.isInteger(f.headroom)) throw new Error('여유율은 정수여야 합니다.');
  // 기존 저장 견적의 효율값은 등급이 없는 경우에만 기본 등급 유추에 사용합니다.
  const gradeFromLegacy={'0.80':'standard','0.85':'bronze','0.88':'silver','0.90':'gold','0.92':'platinum','0.94':'titanium','0.95':'ruby'};
  f.psuGrade=limitText_(raw.psuGrade || (raw.psuWatt && raw.psuEfficiency
    ? gradeFromLegacy[Number(raw.psuEfficiency).toFixed(2)] : '') || '', 20);
  if(f.psuGrade && !PSU_GRADES[f.psuGrade])throw new Error('80 PLUS 인증 등급을 다시 선택하세요.');
  f.psuEfficiency=f.psuGrade?PSU_GRADES[f.psuGrade].efficiency:0.90; // 미선택 시 벽면 환산용 가정
  f.psuWatt=boundedNumber_(raw.psuWatt===undefined?0:raw.psuWatt,0,2500,'선택한 PSU 정격');
  if(f.psuWatt && (!Number.isInteger(f.psuWatt)||f.psuWatt%50!==0))throw new Error('PSU 정격은 50W 단위로 선택해 주세요.');
  f.psuFormFactor=limitText_(raw.psuFormFactor || '', 10);
  if(f.psuFormFactor && !PSU_FORM_FACTORS[f.psuFormFactor])throw new Error('PSU 규격이 올바르지 않습니다.');
  f.psuModular=limitText_(raw.psuModular || '', 10);
  if(f.psuModular && !PSU_MODULAR[f.psuModular])throw new Error('PSU 모듈러 방식을 다시 선택하세요.');
  f.casePsuSupport=limitText_(raw.casePsuSupport || 'unknown', 16);
  if(!Object.prototype.hasOwnProperty.call(CASE_PSU_SUPPORT,f.casePsuSupport))throw new Error('케이스 PSU 지원 규격을 다시 확인하세요.');
  f.peripherals = validatePeripherals_(raw.peripherals || []);

  const cpuData = catalog.find(function(x) {return x.type==='cpu' && x.id===f.cpuId;});
  const gpuData = catalog.find(function(x) {return x.type==='gpu' && x.id===f.gpuId;});
  if (!cpuData && f.cpuId && f.cpuId!=='custom') throw new Error('CPU 모델을 다시 선택해 주세요.');
  if (!gpuData && f.gpuId && f.gpuId!=='custom' && f.gpuId!=='none') throw new Error('GPU 모델을 다시 선택해 주세요.');
  if (f.cpuId==='custom' && (!f.customCpuName || !f.customCpuW)) throw new Error('직접 입력 CPU의 이름과 전력을 지정하세요.');
  if (f.gpuId==='custom' && (!f.customGpuName || !f.customGpuW)) throw new Error('직접 입력 GPU의 이름과 전력을 지정하세요.');
  const boardRow = (specs.boardFactor||[]).find(function(x){return x.id===f.boardFactor;});
  const ramRow = f.ramType && f.ramCapacity ? makeMemoryBudget_(f.ramType, f.ramCapacity):null;
  if (f.boardFactor && !boardRow) throw new Error('지원하지 않는 메인보드 폼팩터입니다.');

  const cpuRow = (specs.cpu||[]).find(function(x){return x.id===f.cpuId;});
  const boardAdvice = recommendBoard_(specs.boardFactor || [],f);
  const compatibility = compatibilityChecks_(cpuRow,boardRow,ramRow,f,boardAdvice);


  const cpu=cpuData ? {name:cpuData.name,watts:cpuData.budget || cpuData.watts,source:cpuData.source,basis:cpuData.kind,tier:cpuData.tier||0}
    : f.cpuId==='custom'?{name:f.customCpuName,watts:f.customCpuW,source:'',basis:'직접 입력'}
    : {name:'CPU 미선택',watts:0,source:'',basis:'미선택'};
  const gpu=gpuData?{name:gpuData.name,watts:gpuData.watts,source:gpuData.source,basis:gpuData.kind,tier:gpuData.tier||0}
    : f.gpuId==='custom'?{name:f.customGpuName,watts:f.customGpuW,source:'',basis:'직접 입력'}
    : {name:f.gpuId==='none'?'외장 GPU 없음':'GPU 미선택',watts:0,source:'',basis:'미선택'};
  const makerMinimum = gpuData ? gpuData.psu : 0;
  const boardLookup = {standard:40,gaming:55,workstation:75};
  const coolerLookup = {air:5,aio240:15,aio360:22};
  const peripheralItems = summarizePeripherals_(f.peripherals);
  const usbPeripheralW = peripheralItems.filter(function(d){return d.power==='usb';}).reduce(function(sum,d){return sum + d.totalW;},0);
  const acPeripheralW = peripheralItems.filter(function(d){return d.power==='ac';}).reduce(function(sum,d){return sum + d.totalW;},0);
  const breakdown = {
    cpu:cpu.watts + f.cpuOffset,
    gpu:gpu.watts + f.gpuOffset,
    board:boardRow ? boardRow.budget : 0,
    expansion:f.expansionCount*12,
    cooler:coolerLookup[f.coolerType] || 0,
    ram:f.ramCount * (ramRow ? ramRow.watts : 0),
    storage:f.nvmeCount*6 + f.sataCount*5 + f.hddCount*9,
    fans:f.fanCount*3,
    extra:f.extraW,
    usb:usbPeripheralW
  };
  const total = Object.keys(breakdown).reduce(function(sum, k) {return sum + breakdown[k];}, 0);
  const to50 = function(v) {return Math.ceil(v/50)*50;};
  const minimum = total===0&&makerMinimum===0?0:to50(Math.max(350,total*1.15,makerMinimum));
  const recommended = total===0&&makerMinimum===0?0:to50(Math.max(450,total*(1+f.headroom/100),makerMinimum));
  const psuChoice = checkPsuChoice_(f,total,minimum,recommended);
  const wallPcW = Math.ceil(total/f.psuEfficiency);
  const wallEstimateW = wallPcW + acPeripheralW;
  const sourceNote = cpu.name + ': ' + cpu.basis + (cpu.basis==='AMD TDP' ? '×1.35(예산 추정)' : '') + ' / ' + gpu.name + ': ' + gpu.basis;
  const state=!f.cpuId||!f.boardFactor||!f.ramType||!f.ramCount?'작성 중':compatibility.some(function(x){return x.level==='error'||x.level==='warn';})?'검토 필요':'완성 가능';
  const displayAdvice = gpuDisplayAdvice_(gpuData);
  return {form:f,state:state,cpu:cpu, gpu:gpu, breakdown:breakdown, total:total, minimum:minimum, recommended:recommended,
    makerMinimum:makerMinimum, sourceNote:sourceNote, psuChoice:psuChoice, board:boardRow||null, memory:ramRow||null, displayAdvice:displayAdvice, boardAdvice:boardAdvice, compatibility:compatibility, peripheralItems:peripheralItems, usbPeripheralW:usbPeripheralW, acPeripheralW:acPeripheralW, wallPcW:wallPcW, wallEstimateW:wallEstimateW, estimated:true, disclaimer:'전력 예산 추정치입니다. 실제 PSU 구매 전 제조사 및 그래픽카드 제조사 권장 출력·커넥터·품질을 확인하세요.'};
}


/** UI 데이터는 저장 전에 서버의 허용 목록/전력값으로 검증합니다. */
function validatePeripherals_(items) {
  if (!Array.isArray(items) || items.length > 30) throw new Error('주변기기는 최대 30종까지 추가할 수 있습니다.');
  return items.map(function(p) {
    if (!p || typeof p !== 'object') throw new Error('주변기기 입력이 올바르지 않습니다.');
    const type = limitText_(p.type, 32);
    const option = limitText_(p.option, 44);
    const category = PERIPHERAL_CATALOG.find(function(c){return c.type===type;});
    const opt = category && category.options.find(function(o){return o.id===option;});
    if (!opt) throw new Error('지원하지 않는 주변기기 종류 또는 사양입니다.');
    const quantity = boundedNumber_(p.quantity, 1, 12, '주변기기 수량');
    if (!Number.isInteger(quantity)) throw new Error('주변기기 수량은 정수로 입력하세요.');
    const watts = opt.manual ? boundedNumber_(p.watts, 1, opt.power==='usb'?120:1500, '직접 전력') : opt.watts;
    return {type:type,option:option,quantity:quantity,watts:watts};
  });
}
function summarizePeripherals_(items) {
  return items.map(function(p){
    const group = PERIPHERAL_CATALOG.find(function(c){return c.type===p.type;});
    const option = group.options.find(function(o){return o.id===p.option;});
    return {type:p.type, option:p.option, label:group.label+' · '+option.label,
      quantity:p.quantity, watts:p.watts, totalW:p.watts*p.quantity, power:option.power};
  });
}
/** 기존 v1 기록의 JSON 열을 이동시키지 않고, 새 열을 오른쪽에만 추가합니다. */
function migrateHistoryHeaders_(sheet) {
  if (sheet.getMaxColumns() < HISTORY_HEADERS.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), HISTORY_HEADERS.length-sheet.getMaxColumns());
  if (sheet.getLastRow()===0) {prepareHeaders_(sheet,HISTORY_HEADERS);return;}
  const existing=sheet.getRange(1,1,1,HISTORY_HEADERS.length).getDisplayValues()[0];
  const firstDiff=existing.findIndex(function(v,i){return v.trim()!==HISTORY_HEADERS[i];});
  if (firstDiff===-1) return;
  const suffixBlank=existing.slice(firstDiff).every(function(v){return !v.trim();});
  if (!suffixBlank || firstDiff < HISTORY_HEADERS.indexOf('전체 견적(JSON)')+1) {
    throw new Error('견적기록 헤더가 예상과 달라 자동 마이그레이션하지 않았습니다.');
  }
  sheet.getRange(1,firstDiff+1,1,HISTORY_HEADERS.length-firstDiff)
       .setValues([HISTORY_HEADERS.slice(firstDiff)])
       .setFontWeight('bold').setBackground('#233b6b').setFontColor('#ffffff');
}

function getSpreadsheet_() {
  const id=PropertiesService.getScriptProperties().getProperty(APP.PROPERTY_KEY) || APP.HISTORY_INITIAL_ID;
  if (!id) throw new Error('초기 설정이 필요합니다. Apps Script 편집기에서 setupProject 함수를 한 번 실행해 주세요.');
  return SpreadsheetApp.openById(id);
}
function getRequiredSheet_(ss,title,headers) {
  const sheet=ss.getSheetByName(title);
  if (!sheet) throw new Error('"'+title+'" 탭이 없습니다. setupProject()를 다시 실행해 주세요.');
  if (sheet.getLastRow()<1) throw new Error('"'+title+'" 헤더가 없습니다. setupProject()를 실행해 주세요.');
  const actual=sheet.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if (actual.some(function(h,i){return h.trim()!==headers[i];})) throw new Error('"'+title+'" 시트의 헤더가 설정과 다릅니다.');
  return sheet;
}
function prepareHeaders_(sheet,headers) {
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(),headers.length-sheet.getMaxColumns());
  if (sheet.getLastRow()===0) {
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
    sheet.getRange(1,1,1,headers.length).setFontWeight('bold').setBackground('#10213b').setFontColor('#e4f9ff');
  } else {
    const actual=sheet.getRange(1,1,1,headers.length).getDisplayValues()[0];
    if(actual.some(function(h,i){return h.trim()!==headers[i];})) throw new Error('기존 '+sheet.getName()+'의 첫 번째 행이 예상 헤더와 다릅니다. 기존 데이터를 덮어쓰지 않았습니다.');
  }
}
function boundedNumber_(value,min,max,label) {
  if (value === '' || value === null || typeof value === 'boolean' || !Number.isFinite(Number(value))) throw new Error(label + ' 값이 올바르지 않습니다.');
  const n=Number(value);
  if(n<min||n>max) throw new Error(label+'은(는) '+min+'~'+max+' 범위로 입력해 주세요.');
  return n;
}
function limitText_(v,max){return String(v||'').trim().slice(0,max);}
function safeForSheet_(v){return /^[\s]*[=+\-@]/.test(v) ? "'"+v : v;}


/** 사양 시트는 기존 열을 유지하면서 오른쪽으로 새 열만 추가합니다. */
function prepareSpecHeaders_(sheet,cols){
  if(sheet.getMaxColumns()<cols.length)sheet.insertColumnsAfter(sheet.getMaxColumns(),cols.length-sheet.getMaxColumns());
  if(sheet.getLastRow()===0){prepareHeaders_(sheet,cols);return;}
  const existing=sheet.getRange(1,1,1,cols.length).getDisplayValues()[0];
  const first=existing.findIndex(function(x,i){return x.trim()!==cols[i];});
  if(first===-1)return;
  if(first<cols.length-1 && existing.slice(first).every(function(x){return !x.trim();})){
    sheet.getRange(1,first+1,1,cols.length-first).setValues([cols.slice(first)]);
    return;
  }
  if(first===cols.length-1 && !existing[first]){sheet.getRange(1,cols.length).setValue(cols[cols.length-1]);return;}
  throw new Error('사양DB '+sheet.getName()+'의 헤더가 예상과 다릅니다. 기존 데이터는 변경하지 않았습니다.');
}
/** 별도의 부품 사양 시트를 1회 만들고, 기존 내용은 보존합니다. */
function setupSpecSpreadsheet_() {
  const props=PropertiesService.getScriptProperties();
  let id=props.getProperty(APP.SPEC_PROPERTY_KEY) || APP.SPEC_INITIAL_ID;
  // 기존 사양 DB가 있다면 재활용하고, 없다면 새로 생성합니다.
  let ss=id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create(APP.SPEC_NAME);
  if (!id) ss.setSpreadsheetTimeZone('Asia/Seoul');
  if (!props.getProperty(APP.SPEC_PROPERTY_KEY)) props.setProperty(APP.SPEC_PROPERTY_KEY,ss.getId());
  Object.keys(SPEC_HEADERS).forEach(function(title) {
    let sheet=ss.getSheetByName(title);
    if (!sheet) sheet=ss.insertSheet(title);
    const cols=SPEC_HEADERS[title];
    prepareSpecHeaders_(sheet,cols);
    const existingIds = new Set(sheet.getLastRow()>1 ? sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues().map(function(r){return String(r[0]);}) : []);
    const missing = SPEC_SEED[title].filter(function(r){return !existingIds.has(String(r[0]));});
    if(missing.length)sheet.getRange(sheet.getLastRow()+1,1,missing.length,cols.length).setValues(missing);
    // 새 등급 열은 이전 버전에서 저장한 모델의 빈 칸만 채우고 기존 수치는 건드리지 않습니다.
    if(title==='CPU'||title==='GPU'){
      const c=cols.length, seedTiers={}; SPEC_SEED[title].forEach(function(r){seedTiers[String(r[0])]=r[c-1];});
      if(sheet.getLastRow()>1){const ids=sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();const tierVals=sheet.getRange(2,c,sheet.getLastRow()-1,1).getValues();
        tierVals.forEach(function(v,i){if((v[0]===''||v[0]===null)&&seedTiers[String(ids[i][0])])sheet.getRange(i+2,c).setValue(seedTiers[String(ids[i][0])]);});}
    }
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1,155);
    sheet.setColumnWidth(3,295);
    sheet.setColumnWidth(cols.length-1,320);
  });
  if (!id) {
    const extra=ss.getSheets().filter(function(sh){return !SPEC_HEADERS[sh.getName()] && sh.getLastRow()===0;});
    extra.forEach(function(sh){if(ss.getSheets().length>1)ss.deleteSheet(sh);});
  }
  return ss;
}
/** 별도로 만들어 둔 사양DB를 사용하고 싶을 때 편집기에서 호출할 함수. */
function setSpecSpreadsheetId(id) {
  const clean=String(id||'').trim();
  if(!/^[a-zA-Z0-9_-]{20,}$/.test(clean))throw new Error('부품 사양 스프레드시트 ID를 확인하세요.');
  const ss=SpreadsheetApp.openById(clean);
  Object.keys(SPEC_HEADERS).forEach(function(name){getRequiredSheet_(ss,name,SPEC_HEADERS[name]);});
  PropertiesService.getScriptProperties().setProperty(APP.SPEC_PROPERTY_KEY,clean);
  Logger.log('부품 사양DB 연결 성공: '+ss.getUrl());
  return ss.getUrl();
}
function getSpecSpreadsheet_() {
  const id=PropertiesService.getScriptProperties().getProperty(APP.SPEC_PROPERTY_KEY) || APP.SPEC_INITIAL_ID;
  if(!id)throw new Error('부품 사양DB 초기 설정이 필요합니다. setupProject()를 다시 실행하세요.');
  return SpreadsheetApp.openById(id);
}
function readSpecs_(ss) {
  const all={cpu:[],gpu:[],board:[],memory:[],formFactor:[],boardFactor:[]};
  const keyMap={'CPU':'cpu','GPU':'gpu','메모리':'memory','메인보드 규격':'boardFactor'};
  Object.keys(keyMap).forEach(function(tab){
    const sh=getRequiredSheet_(ss,tab,SPEC_HEADERS[tab]);
    const count=sh.getLastRow()-1;
    if(count<=0)return;
    const rows=sh.getRange(2,1,count,SPEC_HEADERS[tab].length).getValues();
    rows.forEach(function(r){
      if(!r[0]||!r[2] && tab!=='폼팩터')return;
      const f=function(n){return Number(r[n])||0;};
      let p;
      if(tab==='CPU')p={id:String(r[0]),brand:String(r[1]),name:String(r[2]),socket:String(r[3]),cores:String(r[4]),watts:f(5),kind:String(r[6]),budget:f(7),ram:String(r[8]),notes:String(r[9]),source:String(r[10]),checked:String(r[11]),tier:Number(r[12])||0};
      if(tab==='GPU')p={id:String(r[0]),brand:String(r[1]),name:String(r[2]),vram:f(3),watts:f(4),kind:String(r[5]),psu:f(6),connector:String(r[7]),notes:String(r[8]),source:String(r[9]),checked:String(r[10]),tier:Number(r[11])||0};

      if(tab==='메모리')p={id:String(r[0]),brand:String(r[1]),name:String(r[2]),ram:String(r[3]),capacity:f(4),kitModules:f(5),speed:f(6),voltage:f(7),watts:f(8),notes:String(r[9]),source:String(r[10]),checked:String(r[11])};
      if(tab==='메인보드 규격')p={id:String(r[0]),name:String(r[1]),size:String(r[2]),budget:f(3),slots:f(4),slotsRange:String(r[5]),pcie:f(6),pcieRange:String(r[7]),m2:f(8),m2Range:String(r[9]),sata:f(10),sataRange:String(r[11]),expansionSlots:f(12),usage:String(r[13]),features:String(r[14]),notes:String(r[15]),source:String(r[16]),checked:String(r[17])};
      if(p)all[keyMap[tab]].push(p);
    });
  });
  return all;
}
function specsToCatalog_(specs) {
  return specs.cpu.filter(function(p){return p.watts>0&&p.budget>0;}).map(function(p){return {type:'cpu',id:p.id,brand:p.brand,name:p.name,watts:p.watts,kind:p.kind==='TDP'?'AMD TDP':p.kind,psu:0,source:p.source,checked:p.checked,budget:p.budget,socket:p.socket,ram:p.ram,tier:p.tier};})
  .concat(specs.gpu.filter(function(p){return p.watts>0;}).map(function(p){return {type:'gpu',id:p.id,brand:p.brand,name:p.name,watts:p.watts,kind:p.kind,psu:p.psu,source:p.source,checked:p.checked,connector:p.connector,vram:p.vram,tier:p.tier};}));
}
/** 규격당 대표적 용량 기준의 ‘권장 안내’. 실제 제품별 슬롯 수를 보장하지 않습니다. */
function recommendBoard_(options,f){
  const order=['Mini-ITX','M-ATX','ATX','E-ATX'];
  const demand={ram:f.ramCount,m2:f.nvmeCount,sata:f.sataCount+f.hddCount,expansion:f.expansionCount};
  if(!Object.values(demand).some(Boolean) && !f.boardFactor)return {recommended:'미선택',reason:'부품 수량을 선택하면 검토 규격을 안내합니다.',withinTypical:true,note:'실제 제품별 슬롯 수 확인'};
  const match=options.find(function(b){return b.slots>=demand.ram&&b.m2>=demand.m2&&b.sata>=demand.sata&&b.expansionSlots>=demand.expansion;});
  const chosen=match || options.find(function(b){return b.id==='E-ATX';}) || options[options.length-1];
  const recommended=chosen ? chosen.id : 'ATX';
  const reason='RAM '+demand.ram+'개 / NVMe '+demand.m2+'개 / SATA '+demand.sata+'개 / 추가 PCIe 카드 '+demand.expansion+'개 기준';
  return {recommended:recommended,reason:reason,withinTypical:!!match,note:'메인보드의 실제 RAM·M.2·SATA·PCIe 슬롯 수는 개별 모델별로 달라집니다.'};
}
/** RAM 전력은 제조사 실측이 아닌 설계 예산; 모듈 용량과 세대만 사용합니다. */
function makeMemoryBudget_(type, capacity) {
  const watts = type==='DDR5' ? (capacity<=16?6:capacity<=32?8:10) : (capacity<=16?4:capacity<=32?5:7);
  return {id:type+'-'+capacity, name:type+' '+capacity+'GB/모듈', ram:type,capacity:capacity,watts:watts,
    notes:'1개당 전력 추정치이며 RGB·오버클럭·전압에 따라 달라집니다.'};
}
/** 공식 FPS 수치가 아닌 상대적 제품 포지션과 VRAM에 기초한 모니터 선택 참고 가이드. */
function gpuDisplayAdvice_(gpu) {
  if(!gpu || !gpu.tier) return {resolution:'별도 확인',refresh:'별도 확인',summary:'정확한 GPU 모델·게임·설정을 확인해 주세요.'};
  const tier=Number(gpu.tier),vram=Number(gpu.vram)||0;
  let resolution='FHD 1080p', refresh='60~75Hz';
  if(tier===2){resolution='FHD 1080p';refresh='75~144Hz';}
  if(tier===3){resolution=vram>=10?'FHD 1080p / QHD 1440p':'FHD 1080p';refresh='FHD 144~240Hz 또는 QHD 60~100Hz';}
  if(tier===4){resolution=vram>=10?'QHD 1440p (4K는 조건부)':'QHD 1440p';refresh='QHD 100~165Hz / 4K 60Hz 목표';}
  if(tier>=5){resolution=vram>=12?'QHD 1440p / 4K UHD':'QHD 1440p';refresh=vram>=12?'QHD 144~240Hz / 4K 60~144Hz 목표':'QHD 144~240Hz';}
  return {resolution:resolution, refresh:refresh, summary:resolution+' · '+refresh,
    disclaimer:'GPU 성능 단계에 따른 모니터 선택 가이드이며 실제 게임 FPS 보장값이 아닙니다. 게임·옵션·업스케일링·CPU 성능에 따라 달라집니다.'};
}

function compatibilityChecks_(cpu,board,ram,f,advice){
  const a=[];
  if(f.cpuId && f.ramCount===0)a.push({level:'info',text:'메모리 모듈을 아직 선택하지 않았습니다.'});
  if(f.ramCount>0 && (!f.ramType||!f.ramCapacity))a.push({level:'warn',text:'RAM 개수만 입력되었습니다. DDR 규격과 모듈 용량을 선택하기 전까지 RAM 전력은 계산되지 않습니다.'});
  if(f.gpuId==='none' && f.cpuId)a.push({level:'info',text:'외장 GPU가 없으므로 CPU 내장 그래픽 지원 여부와 메인보드 영상 출력을 확인하세요.'});
  if(cpu && ram && cpu.ram==='DDR5' && ram.ram!=='DDR5')a.push({level:'error',text:'선택한 CPU 플랫폼은 DDR5가 필요합니다. RAM 규격을 변경하세요.'});
  if(cpu && ram && cpu.ram==='DDR4' && ram.ram!=='DDR4')a.push({level:'error',text:'선택한 CPU 플랫폼은 DDR4가 필요합니다. RAM 규격을 변경하세요.'});
  if(cpu && cpu.ram==='DDR4/DDR5')a.push({level:'info',text:'CPU는 DDR4와 DDR5를 지원하지만 실제 메인보드는 지정된 DDR 규격만 지원합니다. 구매할 보드에서 확인하세요.'});
  if(f.gpuId && f.gpuId!=='none')a.push({level:'info',text:'외장 GPU의 VRAM(GDDR)은 PC 메모리 DDR4/DDR5와 별개입니다. GPU와 시스템 RAM 사이에는 직접적인 DDR 규격 호환 검사가 필요하지 않습니다.'});
  if(f.ramType==='DDR5' && f.ramCount>=4)a.push({level:'info',text:'DDR5 모듈 4개 구성은 CPU·메인보드·메모리의 실제 지원 속도를 확인해야 합니다.'});
  if(board){
    if(f.ramCount>board.slots)a.push({level:'warn',text:board.id+' 대표 RAM 슬롯 '+board.slots+'개보다 많습니다.'});
    if(f.nvmeCount>board.m2)a.push({level:'warn',text:board.id+' 대표 M.2 슬롯 '+board.m2+'개보다 NVMe가 많습니다.'});
    if(f.sataCount+f.hddCount>board.sata)a.push({level:'warn',text:board.id+' 대표 SATA 포트 '+board.sata+'개를 초과합니다.'});
    if(f.expansionCount>board.expansionSlots)a.push({level:'warn',text:board.id+' 대표 추가 확장 카드 수 '+board.expansionSlots+'개를 초과합니다.'});
    if(board.id==='Mini-ITX')a.push({level:'info',text:'소형 케이스는 GPU 길이·슬롯 두께·쿨러 공간을 확인하세요.'});
    if(board.id==='E-ATX')a.push({level:'info',text:'E-ATX는 실제 보드 폭과 케이스 지원 범위가 제품마다 다릅니다.'});
  }
  if(board && (f.ramCount>board.slots||f.nvmeCount>board.m2||f.sataCount+f.hddCount>board.sata||f.expansionCount>board.expansionSlots))a.push({level:'info',text:'추가 부품 기준 '+advice.recommended+' 규격을 우선 검토하세요(대표값 기준).'});
  if(!a.length)a.push({level:'info',text:'부품을 하나씩 선택하면 호환성 안내가 표시됩니다.'});
  if(f.boardFactor)a.push({level:'info',text:'폼팩터만으로 CPU 소켓·BIOS·메모리 지원 여부는 확정할 수 없습니다. 구체적인 모델을 구매할 때 확인하세요.'});
  return a;
}
