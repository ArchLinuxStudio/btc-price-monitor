import { forexProduct, type Product } from "./product-model.js";

interface ChartAssetDescription {
  category: string;
  description: string;
  generic?: true;
  noMarketCap?: true;
}

// Short offline profiles describe the underlying. Prices, market cap and the
// contract terms belong to the selected listing's separate data fields.
type Profiles = Readonly<Record<string, readonly [category: string, description: string]>>;

const crypto: Profiles = {
  BTC: ["数字支付", "比特币是一种点对点数字货币。用户可直接转账，交易由网络节点验证并记录在区块链上。"],
  ETH: ["智能合约", "以太坊让开发者在区块链上运行应用。以太币（ETH）用于支付网络手续费，也可质押参与交易验证。"],
  SOL: ["智能合约", "Solana 支持支付、交易等链上应用。SOL 用于支付手续费，也可委托给验证节点参与质押。"],
  XRP: ["数字支付", "XRP 是 XRP Ledger 的原生资产，可用于转账、支付网络手续费和不同币种间的兑换。"],
  BNB: ["智能合约", "BNB 是 BNB 智能链的原生代币，用户用它支付转账和运行智能合约的费用。"],
  DOGE: ["数字支付", "狗狗币起源于柴犬表情包，拥有独立的区块链，可用于转账和网络打赏。"],
  ADA: ["智能合约", "Cardano 是支持智能合约的区块链。持有者可用 ADA 支付交易费、参与质押和治理投票。"],
  TRX: ["智能合约", "波场（TRON）支持代币转账和智能合约。用户可质押 TRX 获取处理交易所需的带宽和能量。"],
  XLM: ["数字支付", "Stellar 网络让不同币种之间的支付和兑换在链上完成。XLM 用于支付网络手续费。"],
  LTC: ["数字支付", "莱特币基于比特币的开源代码开发，支持用户之间直接转账。"],
  BCH: ["数字支付", "比特币现金由比特币网络分叉而来，通过扩大区块容量来容纳更多支付交易。"],
  AVAX: ["智能合约", "Avalanche 支持开发者建立独立区块链。AVAX 用于支付主网交易费和参与质押。"],
  SUI: ["智能合约", "Sui 将数字资产表示为可由应用操作的链上对象。SUI 用于支付网络费用和参与质押。"],
  APT: ["智能合约", "Aptos 是采用 Move 语言构建应用的区块链。APT 用于支付交易费和参与质押。"],
  NEAR: ["智能合约", "NEAR 通过分片并行处理交易，为链上应用提供计算和存储。NEAR 代币可用于支付网络费用。"],
  DOT: ["跨链网络", "Polkadot 让不同区块链共享安全保障并互相传递消息。DOT 持有者可参与质押和治理。"],
  ATOM: ["跨链网络", "Cosmos Hub 通过跨链通信协议连接其他区块链。ATOM 用于质押和治理投票。"],
  TON: ["智能合约", "Toncoin 是 TON 区块链的原生代币，可用于支付转账、运行应用和存储数据的费用。"],
  ETHW: ["智能合约", "EthereumPoW 从以太坊分叉而来，继续采用工作量证明机制确认交易。ETHW 用于支付链上手续费。"],
  ETC: ["智能合约", "以太坊经典（Ethereum Classic）是以太坊早期分叉后延续的区块链，支持智能合约运行，使用 ETC 支付交易费。"],
  ARB: ["以太坊扩容", "Arbitrum 将多笔交易打包后提交到以太坊，以分摊交易成本。ARB 持有者可参与治理投票。"],
  OP: ["以太坊扩容", "Optimism 开发用于搭建以太坊二层网络的 OP Stack。OP 持有者可参与项目治理。"],
  POL: ["以太坊扩容", "Polygon PoS 为转账和链上应用提供交易处理服务。POL 用于支付交易费和参与质押。"],
  OKB: ["智能合约", "OKB 是 X Layer 的原生代币，用户用它支付转账和执行智能合约的网络费用。"],
  LINK: ["链上数据", "Chainlink 将行情等外部数据提供给智能合约。LINK 可用于支付网络服务费用。"],
  DIA: ["链上数据", "DIA 汇集多个市场的交易数据，为链上借贷、交易等应用提供价格信息。"],
  FIL: ["分布式存储", "Filecoin 连接需要保存数据的用户与存储服务商，双方可用 FIL 结算存储费用。"],
  HYPE: ["链上交易", "Hyperliquid 提供链上订单簿，支持现货和永续合约交易。HYPE 持有者可质押代币参与网络验证。"],
  UNI: ["链上交易", "Uniswap 让用户通过资金池在链上兑换代币。UNI 持有者可对协议提案投票。"],
  AAVE: ["链上借贷", "Aave 允许用户将资产存入资金池，或提供抵押品后借入其他资产。AAVE 用于协议治理。"],
  ONDO: ["链上金融", "Ondo 将美债等传统金融资产引入区块链。ONDO 是治理代币，持有者可对提案投票。"],
  USDC: ["美元稳定币", "USDC 是 Circle 发行的稳定币，目标是与美元保持等值，常用于链上转账和结算。"],
  USDT: ["美元稳定币", "USDT 是 Tether 发行的稳定币，目标是与美元保持等值，常用于交易计价和跨平台转账。"],
  DAI: ["美元稳定币", "DAI 是由抵押资产支持的稳定币，目标是与美元保持等值，可用于链上支付和借贷。"],
  WBTC: ["封装资产", "Wrapped Bitcoin 用代币代表托管的比特币，让用户在以太坊等网络上使用比特币参与交易和借贷。"],
  PAXG: ["黄金代币", "PAX Gold 是 Paxos 发行的黄金代币，以金库中保管的实物黄金为支持。"],
  TAO: ["人工智能", "Bittensor 将不同的机器学习任务分配给独立子网，通过代币激励参与者提供和评估服务。"],
  WLD: ["数字身份", "World 项目通过 World ID 帮助应用验证用户是真人。WLD 是该网络的代币。"],
  SHIB: ["社区代币", "柴犬币（Shiba Inu）起源于以柴犬为主题的网络社区，也可在 ShibaSwap 等应用中交易。"],
  PEPE: ["社区代币", "PEPE 是以网络表情中的青蛙形象为主题、在以太坊上发行的社区代币。"],
  BONK: ["社区代币", "BONK 是 Solana 生态中以柴犬为主题的社区代币，最初通过空投分发给社区成员。"],
  WIF: ["社区代币", "dogwifhat 是 Solana 上的社区代币，主题来自一张戴帽柴犬的照片。"],
  SPX: ["社区代币", "SPX6900 是以股市指数为灵感的社区代币，价格由代币市场的买卖决定。"],
};

const alphabet = "Alphabet 旗下的 Google 提供搜索、广告、地图和云计算服务，也运营视频平台 YouTube。";
const berkshire = "伯克希尔·哈撒韦旗下业务涵盖保险、铁路、能源和制造业，并持有多家上市公司的股票。";
const tencent = "腾讯运营微信、QQ 等社交平台，业务也涵盖网络游戏、数字支付、广告和云计算。";
const xiaomi = "小米研发和销售智能手机、家用电器及联网设备，也生产和销售电动汽车。";
const skHynix = "SK 海力士生产 DRAM、NAND 闪存和高带宽内存，应用于服务器、移动设备和人工智能加速器。";
const equities: Profiles = {
  AAPL: ["消费电子", "苹果设计和销售 iPhone、Mac 等设备，并提供 App Store、iCloud 等数字服务。"],
  MSFT: ["软件与云服务", "微软开发 Windows 和 Microsoft 365 办公软件，并通过 Azure 提供云计算服务。"],
  NVDA: ["半导体", "英伟达设计图形处理器（GPU）和加速计算平台，应用于人工智能训练与推理、数据中心和游戏。"],
  TSLA: ["电动车与储能", "特斯拉设计和制造电动汽车、储能电池和太阳能产品，也运营充电网络。"],
  AMZN: ["电商与云服务", "亚马逊经营网上零售、第三方商家平台和物流配送，并通过 AWS 提供云计算服务。"],
  META: ["社交网络", "Meta 运营 Facebook、Instagram 和 WhatsApp 等应用，向商家提供数字广告服务。"],
  GOOG: ["互联网服务", alphabet],
  GOOGL: ["互联网服务", alphabet],
  AMD: ["半导体", "AMD 设计处理器、显卡和计算加速芯片，应用于个人电脑、游戏主机和数据中心。"],
  AVGO: ["半导体与软件", "博通提供网络通信芯片和定制计算芯片，也开发面向企业的数据中心软件。"],
  INTC: ["半导体", "英特尔设计和制造个人电脑及服务器处理器，并为其他芯片设计公司提供代工服务。"],
  MU: ["存储芯片", "美光科技生产 DRAM 内存和 NAND 闪存，用于服务器、电脑、手机和固态硬盘。"],
  SKHY: ["存储芯片", skHynix],
  SKHYNIX: ["存储芯片", skHynix],
  TSM: ["芯片代工", "台积电根据客户的芯片设计制造晶圆，并提供先进封装等服务。"],
  SMIC: ["芯片代工", "中芯国际为芯片设计公司提供晶圆制造服务，产品用于通信、消费电子和工业设备等领域。"],
  ASML: ["半导体设备", "阿斯麦制造光刻机，帮助芯片厂商将微小的电路图案转印到晶圆上。"],
  PLTR: ["数据分析", "Palantir 为企业和政府机构提供数据整合与分析软件，用于生产调度、供应链管理等工作。"],
  NFLX: ["在线视频", "奈飞通过订阅和广告提供在线视频服务，并制作和发行电影、剧集及纪录片。"],
  ORCL: ["软件与云服务", "甲骨文开发数据库和企业管理软件，并提供云计算、数据存储等基础设施。"],
  BABA: ["电商与云服务", "阿里巴巴经营淘宝、天猫等电商平台，并通过阿里云提供计算和存储服务。"],
  PDD: ["电子商务", "拼多多集团运营拼多多和 Temu 等购物平台，连接商家与消费者。"],
  JD: ["电子商务", "京东经营网上零售和第三方商家平台，并提供仓储、配送及供应链服务。"],
  BIDU: ["互联网服务", "百度提供互联网搜索、在线广告和人工智能云服务，也开发自动驾驶技术。"],
  TENCENT: ["互联网服务", tencent],
  TENCENTHKD: ["互联网服务", tencent],
  XIAOMI: ["消费电子", xiaomi],
  XIAOMIHKD: ["消费电子", xiaomi],
  CATL: ["电池与储能", "宁德时代为电动汽车和储能系统开发电池、电池管理系统及相关材料。"],
  POPMART: ["潮流玩具", "泡泡玛特与艺术家和品牌合作设计玩具，通过线下门店和电商平台销售收藏玩偶等产品。"],
  NIO: ["电动汽车", "蔚来研发和销售智能电动汽车，并为车主提供充电、换电和电池租用服务。"],
  XPEV: ["电动汽车", "小鹏汽车研发和销售智能电动汽车，并开发辅助驾驶系统。"],
  LI: ["电动汽车", "理想汽车研发和销售增程式及纯电动汽车，产品面向家庭出行需求。"],
  COIN: ["数字资产服务", "Coinbase 为个人和机构提供数字资产交易、托管和钱包服务。"],
  MSTR: ["比特币储备", "Strategy（原 MicroStrategy）将比特币作为主要储备资产，也提供企业数据分析软件。"],
  HOOD: ["证券经纪", "Robinhood 通过线上平台为个人提供股票、期权和加密资产等交易服务。"],
  CRCL: ["数字支付", "Circle 发行美元稳定币 USDC，并为企业提供基于区块链的支付和结算服务。"],
  JPM: ["银行", "摩根大通向个人和企业提供存贷款、支付、投资银行和资产管理服务。"],
  V: ["支付网络", "Visa 连接商户、收单机构和发卡银行，处理银行卡及数字支付交易。"],
  MA: ["支付网络", "万事达卡运营电子支付网络，为银行和商户提供交易处理及风险管理服务。"],
  "BRK.B": ["多元化控股", berkshire],
  BRKB: ["多元化控股", berkshire],
  XOM: ["能源", "埃克森美孚从事石油和天然气勘探、开采与炼制，也生产石化产品。"],
  KO: ["食品饮料", "可口可乐公司经营碳酸饮料、果汁和饮用水等品牌，通过装瓶合作伙伴生产和分销饮品。"],
  WMT: ["零售", "沃尔玛经营超市、山姆会员店和网上零售平台，销售食品及日用品等商品。"],
  COST: ["零售", "开市客通过会员制仓储商店和线上渠道销售食品、日用品及家电等商品。"],
  DIS: ["文化娱乐", "迪士尼制作和发行影视节目，运营流媒体服务、主题乐园及度假区。"],
  UBER: ["出行与配送", "优步通过线上平台连接乘客和司机，也提供餐饮外卖与货运服务。"],
  ABNB: ["在线旅行", "爱彼迎提供住宿和旅行体验预订平台，连接房东、体验提供者与旅客。"],
};

// ETF-linked swaps share the equity asset class in the exchange directories.
// Keep these separate from company shares, even without an online profile.
const funds: Profiles = {
  SPY: ["指数基金", "SPY 跟踪标普 500 指数，通过持有指数成分股反映美国大型上市公司的整体表现。"],
  VOO: ["指数基金", "VOO 是先锋领航旗下跟踪标普 500 指数的基金，投资于美国大型上市公司。"],
  IVV: ["指数基金", "IVV 是安硕旗下跟踪标普 500 指数的基金，主要投资于美国大型上市公司。"],
  QQQ: ["指数基金", "QQQ 跟踪纳斯达克 100 指数，覆盖在纳斯达克上市的大型非金融公司。"],
  IWM: ["指数基金", "IWM 跟踪罗素 2000 指数，主要反映美国小型上市公司的股价表现。"],
  SMH: ["半导体基金", "SMH 投资于在美国上市的半导体和芯片制造设备企业，跟踪该行业的股价表现。"],
  SOXX: ["半导体基金", "SOXX 跟踪半导体行业指数，投资于芯片设计、制造和设备供应等领域的公司。"],
  TLT: ["债券基金", "TLT 跟踪剩余期限超过 20 年的美国国债指数，价格对长期利率的变化较为敏感。"],
  QLD: ["杠杆基金", "QLD 的目标是获得纳斯达克 100 指数单日涨跌幅的两倍。多日累计表现可能偏离这个倍数。"],
  NVDL: ["杠杆基金", "NVDL 的目标是获得英伟达股票单日涨跌幅的两倍。多日累计表现可能偏离这个倍数。"],
  TQQQ: ["杠杆基金", "TQQQ 的目标是获得纳斯达克 100 指数单日涨跌幅的三倍。多日累计表现可能偏离这个倍数。"],
  SQQQ: ["反向杠杆基金", "SQQQ 的目标是获得纳斯达克 100 指数单日涨跌幅的负三倍。多日累计表现可能偏离这个倍数。"],
  GLD: ["黄金基金", "GLD 通过持有实物黄金跟踪金价，基金份额的价值也会受到管理费用影响。"],
  SLV: ["白银基金", "SLV 通过持有实物白银跟踪银价，基金份额的价值也会受到管理费用影响。"],
  IBIT: ["比特币基金", "IBIT 是贝莱德旗下的比特币信托产品，通过持有比特币跟踪其市场价格。"],
  BITO: ["比特币基金", "BITO 主要通过比特币期货等衍生品跟踪比特币表现，合约换月会影响基金表现。"],
  USO: ["原油基金", "USO 主要通过期货合约跟踪 WTI 原油的每日价格变化，合约换月会影响基金表现。"],
  TRAHK: ["指数基金", "盈富基金跟踪恒生指数，通过持有指数成分股反映香港股票市场的表现。"],
};

// Remaining fund and trust listings in assets/product-icons/*-sources.json.
const otherFunds = new Set([
  "AAPU", "AGG", "AMDL", "AMZU", "ARTY", "BOTZ", "BWET", "CONL", "CSOPSAMSUNG2L", "CSOPSKHYNIX2L",
  "DRAM", "EEM", "EIDO", "EWJ", "EWT", "EWY", "EWZ", "EWZS", "GDX", "GGLL", "IBB", "IEFA", "IGV",
  "INTW", "JEPQ", "KODEX200", "KORU", "KSTR", "KWEB", "LQD", "LYTE", "METU", "MSFU", "MSTU",
  "MUU", "MVLL", "SHLD", "SKDD", "SKUU", "SNXX", "SOXL", "SOXS", "SPCH", "SPYM", "SSPC", "TBT",
  "TMF", "TSLL", "TZA", "URNM", "UVXY", "VCX", "XBI", "XLE", "XLF", "XLK", "XLU", "XLV", "ZCSH",
]);

const commodities: Profiles = {
  XAU: ["贵金属", "黄金用于制作首饰和电子元件，也是央行持有的储备资产之一。"],
  XAG: ["贵金属", "白银导电性强，常用于光伏电池、电子元件和首饰。"],
  XPT: ["贵金属", "铂金耐腐蚀，常用于汽车尾气催化装置、化工生产和首饰。"],
  XPD: ["贵金属", "钯金主要用于汽车尾气催化装置，也用于电子元件和化工生产。"],
  XCU: ["工业金属", "铜具有良好的导电性和导热性，广泛用于电网、电机、建筑管道和电子设备。"],
  CL: ["原油", "西得克萨斯中质原油（WTI）是美国原油市场的定价基准之一，属于轻质低硫原油。"],
  BZ: ["原油", "布伦特原油源自北海油田，布伦特油价是国际海运原油贸易的重要定价基准。"],
  NG: ["天然气", "天然气主要用于发电、供暖和工业生产，也是制造化肥等产品的原料。"],
  H100: ["算力", "ORNN 的 H100 算力价格指数反映租用英伟达 H100 图形处理器的每小时成本。"],
};

function forexDescription(ticker: string): ChartAssetDescription {
  const pair = ticker.replace("/", "");
  const fx = forexProduct(pair.slice(0, 3), pair.slice(3), null);
  if (fx) {
    const [base, quote] = fx.name.replace(" 外汇 CFD", "").split("兑");
    return {
      category: "货币对", noMarketCap: true,
      description: `${fx.symbol} 表示 1 ${base}可兑换多少${quote}。汇率上升意味着${base}相对${quote}升值。`,
    };
  }
  return { category: "汇率", description: `${ticker} 反映外汇市场的汇率变化。`, generic: true, noMarketCap: true };
}

export function describeChartAsset(product: Readonly<Product>): ChartAssetDescription {
  // Use the canonical underlying, never a trading alias such as AMDSTOCKUSDT.
  const ticker = product.quoteCurrency === "USDT" ? product.id.split("-", 1)[0] : product.symbol;
  const name = product.name || ticker;
  switch (product.assetClass) {
    case "index":
      return product.id === "DJIA-INDEX"
        ? { category: "美国蓝筹股", description: "道琼斯工业平均指数按股价加权，反映美国 30 家蓝筹公司的股价表现。股价越高，成分股的权重越大。", noMarketCap: true }
        : { category: "市场指数", description: `${name} 汇总一组成分资产的价格变化，以点数表示。`, generic: true, noMarketCap: true };
    case "etf":
      return product.id === "DIA-ETF"
        ? { category: "指数基金", description: "DIA 是一只跟踪道琼斯工业平均指数的基金，通过持有道指成分股来反映指数表现。", noMarketCap: true }
        : { category: "基金", description: `${name} 的份额可在交易时段内买卖，交易价格可能与每份净值不同。`, generic: true, noMarketCap: true };
    case "forex":
      return forexDescription(ticker);
    case "bond":
      return { category: "债券", description: `该合约跟踪 ${name} 的市场行情。债券价格受利率和发行人信用状况等因素影响。`, generic: true, noMarketCap: true };
    case "commodity": {
      const profile = commodities[ticker];
      if (profile) return { category: profile[0], description: profile[1], noMarketCap: true };
      return { category: "大宗商品", description: `${name} 的市场价格受生产、库存和消费需求变化等因素影响。`, generic: true, noMarketCap: true };
    }
    case "equity": {
      const fund = funds[ticker];
      if (fund) return { category: fund[0], description: fund[1], noMarketCap: true };
      if (otherFunds.has(ticker)) {
        return {
          category: "基金与信托", generic: true, noMarketCap: true,
          description: `${name} 的份额价格由市场交易形成，可能与每份资产净值不同。`,
        };
      }
      // ANTA is a documented collision. Do not infer the issuer from a merged name.
      if (ticker === "ANTA") {
        if (product.venue === "gate") return { category: "运动用品", description: "安踏体育设计、生产和销售运动鞋、运动服装及配件，也经营运动用品零售门店。" };
        if (product.venue === "bybit") return { category: "金融科技", description: "Antalpha 为数字资产行业的机构提供融资和风险管理服务。" };
      }
      const profile = equities[ticker];
      if (profile) return { category: profile[0], description: profile[1] };
      return {
        category: "股票类",
        description: `合约参考 ${ticker === "ANTA" ? ticker : name} 的价格。标的市场休市期间，合约仍可能有价格波动。`,
        generic: true,
      };
    }
    default: {
      // The original BTC and ETH defaults can omit assetClass.
      const profile = crypto[ticker];
      if (profile) return { category: profile[0], description: profile[1] };
      const description = product.marketType === "perpetual"
        ? `合约跟踪加密资产 ${name} 的价格，资金费率会影响持仓成本。`
        : `图中显示加密资产 ${name} 的现货价格，报价单位为${product.quoteCurrency === "USDT" ? " USDT" : "美元"}。`;
      return { category: "加密资产", description, generic: true };
    }
  }
}
