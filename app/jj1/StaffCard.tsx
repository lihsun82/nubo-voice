"use client";
export default function StaffCard(){
 return <section className="jj1-tips" aria-label="員工實卡測試">
  <b>員工專用　·　單張實卡 T5.2</b>
  <p>限已保留的空房。確認後交由值守櫃檯核對並送單，會製作可開門的房卡。</p>
  <button className="jj1-secondary" onClick={()=>location.assign("/jj1/onsite")}>現場配對及選房　→</button>
  <span>1 張　／　10 分鐘　／　不扣款、不辦理入住</span>
 </section>;
}
