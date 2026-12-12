const vendors = [
  "中软国际", "软通动力", "博彦科技", "文思海辉", "柯莱特", "Pactera", "法本信息", "法本", "佰钧成",
  "润和软件", "诚迈科技", "中电金信", "纬创软件", "易宝软件", "微创软件", "Wicresoft", "汉得信息",
  "赛意信息", "拓保软件", "博岳通信", "外企德科", "德科", "FESCO", "Adecco", "科锐国际", "万宝盛华",
  "智联外包", "信华信", "华钦科技", "南天信息", "思特奇", "新致软件", "高伟达", "长亮科技", "天阳科技",
  "科蓝软件", "凌志软件", "海隆软件", "中和软件", "中智", "前锦众程", "任仕达", "锐仕方达", "汇合发展",
  "易才", "京北方", "艾融软件", "泰盈科技", "勤为科技", "位来小猎",
];
const companySignal = new RegExp([...vendors, "人力", "外包", "劳务", "派遣", "人才服务", "猎头", "人事代理", "外服"].join("|"), "i");
const jobSignal = /华为\s*OD|\bOD\b|劳务派遣|第?三方合同|签三方|入驻甲方|外包|驻场|派驻|外派|驻点|外协/i;

// Return the actual keyword so either UI language can explain the match.
export function detectOutsourcing(company: string, title: string, description = ""): string | null {
  return company.replace(/\s+/g, "").match(companySignal)?.[0]
    ?? title.match(jobSignal)?.[0]
    ?? description.match(jobSignal)?.[0]
    ?? null;
}
