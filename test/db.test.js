import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { networkContext } from "../src/context.js";

// db.js opens both SQLite files at import time as a side effect, and resolves
// their paths from NETWORKS[*].dbFile, which honours NEMSCAN_DB_DIR. Point it
// at a fresh scratch directory so this test never touches the real
// cache.db / cache-testnet.db in the repo root. The env var must be set
// before importing db.js (or constants.js indirectly via db.js).
process.env.NEMSCAN_DB_DIR = mkdtempSync(join(tmpdir(), "nemscan-db-test-"));

const {
  setCacheMeta,
  getCacheMeta,
  upsertBlock,
  upsertMosaic,
  upsertNamespace,
  getCachedMosaics,
  getCachedNamespaces,
  upsertMosaicArchive,
  getMosaicsWithArchive,
  getMosaicsWithArchiveCount,
  getMosaicByNsAndName,
  getMosaicsByNamespace,
  getMaxMosaicArchiveNo,
  getCachedBlock,
  upsertMosaicTransfer,
  getMosaicTransfers,
  getMosaicTransfersCount,
  getMaxMosaicTransferNo,
  upsertTxTypeArchive,
  getTxTypeArchive,
  getTxTypeArchiveCount,
  trimTxTypeArchive,
  upsertExchangeAddress,
  getExchangeAddresses,
  getExchangeAddressesNeedingBackfill,
  markExchangeAddressBackfilled,
  bumpExchangeDailyFlow,
  getExchangeDailyFlows,
  getExchangeDailyFlowsForAddress,
  getExchangeList,
  getBlocksHeightRange,
  getBlocksInRange,
  getDb,
} = await import("../src/db.js");

test("mainnet and testnet DB layers are independent", () => {
  networkContext.run("mainnet", () => {
    setCacheMeta("test_marker", "mainnet-value");
  });
  networkContext.run("testnet", () => {
    setCacheMeta("test_marker", "testnet-value");
  });
  networkContext.run("mainnet", () => {
    assert.equal(getCacheMeta("test_marker"), "mainnet-value");
  });
  networkContext.run("testnet", () => {
    assert.equal(getCacheMeta("test_marker"), "testnet-value");
  });
});

test("outside any networkContext.run, db.js defaults to the mainnet layer", () => {
  assert.equal(getCacheMeta("test_marker"), "mainnet-value");
});

test("upsertBlock/getCachedBlock round-trips the raw JSON exactly", () => {
  networkContext.run("mainnet", () => {
    const raw = { height: 123, timeStamp: 456, transactions: [{ type: 257 }] };
    upsertBlock(123, 456, JSON.stringify(raw));
    assert.deepEqual(getCachedBlock(123), raw);
  });
});

test("getCachedBlock returns null for a height that was never persisted", () => {
  networkContext.run("mainnet", () => {
    assert.equal(getCachedBlock(999_999_999), null);
  });
});

test("blocks table is isolated between mainnet and testnet", () => {
  networkContext.run("mainnet", () => {
    upsertBlock(500, 111, JSON.stringify({ network: "mainnet" }));
  });
  networkContext.run("testnet", () => {
    upsertBlock(500, 222, JSON.stringify({ network: "testnet" }));
  });
  networkContext.run("mainnet", () => {
    assert.equal(getCachedBlock(500).network, "mainnet");
  });
  networkContext.run("testnet", () => {
    assert.equal(getCachedBlock(500).network, "testnet");
  });
});

test("upsertMosaicTransfer/getMosaicTransfers round-trips and orders by no DESC", () => {
  networkContext.run("mainnet", () => {
    upsertMosaicTransfer(100, "hashA", "dim", "coin", 5_000_000, 6, "SENDER1", "RECIP1", 111);
    upsertMosaicTransfer(200, "hashB", "dim", "coin", 3_000_000, 6, "SENDER2", "RECIP2", 222);
    const rows = getMosaicTransfers(10, 0);
    assert.equal(rows[0].no, 200);
    assert.equal(rows[0].hash, "hashB");
    assert.equal(rows[1].no, 100);
  });
});

test("getMosaicTransfers filters to a single namespace+mosaic when both are given", () => {
  networkContext.run("mainnet", () => {
    upsertMosaicTransfer(300, "hashC", "other", "thing", 1, 0, "S", "R", 300);
    const rows = getMosaicTransfers(10, 0, "dim", "coin");
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.namespace === "dim" && r.mosaic === "coin"));
    assert.ok(!rows.some((r) => r.no === 300));
  });
});

test("getMosaicTransfers supports offset for pagination", () => {
  networkContext.run("mainnet", () => {
    const page1 = getMosaicTransfers(1, 0, "dim", "coin");
    const page2 = getMosaicTransfers(1, 1, "dim", "coin");
    assert.equal(page1[0].no, 200);
    assert.equal(page2[0].no, 100);
  });
});

test("getMosaicTransfersCount matches filtered and unfiltered result sets", () => {
  networkContext.run("mainnet", () => {
    assert.equal(getMosaicTransfersCount("dim", "coin"), 2);
    assert.ok(getMosaicTransfersCount() >= 3);
  });
});

test("getMaxMosaicTransferNo returns the highest stored no", () => {
  networkContext.run("mainnet", () => {
    assert.equal(getMaxMosaicTransferNo(), 300);
  });
});

test("getMaxMosaicTransferNo returns null when the table is empty", () => {
  networkContext.run("testnet", () => {
    assert.equal(getMaxMosaicTransferNo(), null);
  });
});

test("mosaic_transfers table is isolated between mainnet and testnet", () => {
  networkContext.run("testnet", () => {
    upsertMosaicTransfer(1, "hashT", "t", "coin", 1, 0, "S", "R", 1);
    assert.equal(getMosaicTransfersCount(), 1);
  });
  networkContext.run("mainnet", () => {
    assert.ok(getMosaicTransfersCount() >= 3);
  });
});

test("upsertTxTypeArchive/getTxTypeArchive round-trips and orders by height DESC", () => {
  networkContext.run("mainnet", () => {
    upsertTxTypeArchive("transfer", "hashA", 100, "SENDER1", "RECIP1", 5_000_000, 150000, 111, 257);
    upsertTxTypeArchive("transfer", "hashB", 200, "SENDER2", "RECIP2", 3_000_000, 150000, 222, 257);
    const rows = getTxTypeArchive("transfer", 10, 0);
    assert.deepEqual(rows.map((r) => r.hash), ["hashB", "hashA"]);
  });
});

test("a hash can be archived under two different filter_types independently", () => {
  networkContext.run("mainnet", () => {
    upsertTxTypeArchive("aggregate", "hashDual", 300, "S", "R", 0, 500000, 300, 4100);
    upsertTxTypeArchive("multisig", "hashDual", 300, "S", "R", 0, 500000, 300, 4100);
    assert.equal(getTxTypeArchiveCount("aggregate"), 1);
    assert.equal(getTxTypeArchiveCount("multisig"), 1);
  });
});

test("getTxTypeArchive supports offset for pagination", () => {
  networkContext.run("mainnet", () => {
    const page1 = getTxTypeArchive("transfer", 1, 0);
    const page2 = getTxTypeArchive("transfer", 1, 1);
    assert.notEqual(page1[0].hash, page2[0].hash);
  });
});

test("trimTxTypeArchive keeps only the newest `keep` rows for a filter_type and leaves other filter_types untouched", () => {
  networkContext.run("mainnet", () => {
    for (let i = 1; i <= 5; i++) {
      upsertTxTypeArchive("namespace", `hns${i}`, i * 10, "S", "", 0, 150000, i * 10, 8193);
    }
    upsertTxTypeArchive("importance", "hns-other", 999, "S", "R", 0, 150000, 999, 2049);
    trimTxTypeArchive("namespace", 3);
    assert.equal(getTxTypeArchiveCount("namespace"), 3);
    const rows = getTxTypeArchive("namespace", 10, 0);
    assert.deepEqual(rows.map((r) => r.height), [50, 40, 30]);
    assert.equal(getTxTypeArchiveCount("importance"), 1);
  });
});

test("tx_type_archive is isolated between mainnet and testnet", () => {
  networkContext.run("testnet", () => {
    assert.equal(getTxTypeArchiveCount("transfer"), 0);
  });
});

test("upsertExchangeAddress inserts a new address and getExchangeAddresses returns it", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NEXCHANGE1", "Coincheck", "Coincheck -- Exchange");
    const rows = getExchangeAddresses();
    assert.deepEqual(rows, [
      { address: "NEXCHANGE1", exchange_name: "Coincheck", label: "Coincheck -- Exchange", backfilled: 0 },
    ]);
  });
});

test("upsertExchangeAddress does not overwrite an existing row (dedup on conflict)", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NEXCHANGE2", "Zaif", "Zaif -- Cold Wallet");
    markExchangeAddressBackfilled("NEXCHANGE2");
    upsertExchangeAddress("NEXCHANGE2", "Zaif", "Zaif -- Cold Wallet (updated)");
    const row = getExchangeAddresses().find((r) => r.address === "NEXCHANGE2");
    assert.equal(row.backfilled, 1, "a second upsert must not reset backfilled back to 0");
    assert.equal(row.label, "Zaif -- Cold Wallet", "a second upsert must not overwrite the original label");
  });
});

test("getExchangeAddressesNeedingBackfill returns only rows with backfilled = 0", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NPENDING1", "Bittrex", "Bittrex -- Exchange Wallet");
    upsertExchangeAddress("NDONE1", "Huobi", "Huobi -- Exchange");
    markExchangeAddressBackfilled("NDONE1");
    const pending = getExchangeAddressesNeedingBackfill().map((r) => r.address);
    assert.ok(pending.includes("NPENDING1"));
    assert.ok(!pending.includes("NDONE1"));
  });
});

test("bumpExchangeDailyFlow accumulates inflow/outflow across repeated calls for the same date+address", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NFLOW1", "Kucoin", "Kucoin -- Exchange");
    bumpExchangeDailyFlow("2026-09-01", "NFLOW1", 1_000_000, 0);
    bumpExchangeDailyFlow("2026-09-01", "NFLOW1", 500_000, 200_000);
    bumpExchangeDailyFlow("2026-09-02", "NFLOW1", 0, 300_000);
    const rows = getExchangeDailyFlows("Kucoin", 30);
    assert.deepEqual(rows, [
      { date: "2026-09-01", inflow: 1_500_000, outflow: 200_000 },
      { date: "2026-09-02", inflow: 0, outflow: 300_000 },
    ]);
  });
});

test("getExchangeDailyFlows sums across multiple addresses that share one exchange_name", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NMULTI1", "Poloniex", "Poloniex -- Exchange");
    upsertExchangeAddress("NMULTI2", "Poloniex", "Poloniex -- Cold Wallet");
    bumpExchangeDailyFlow("2026-09-03", "NMULTI1", 1_000_000, 0);
    bumpExchangeDailyFlow("2026-09-03", "NMULTI2", 2_000_000, 500_000);
    const rows = getExchangeDailyFlows("Poloniex", 30);
    assert.deepEqual(rows, [{ date: "2026-09-03", inflow: 3_000_000, outflow: 500_000 }]);
  });
});

test("getExchangeDailyFlows caps to the most recent `days` rows, ascending", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NCAP1", "Yobit", "Yobit");
    for (const d of ["2026-08-01", "2026-08-02", "2026-08-03"]) {
      bumpExchangeDailyFlow(d, "NCAP1", 1, 0);
    }
    const rows = getExchangeDailyFlows("Yobit", 2);
    assert.deepEqual(rows.map((r) => r.date), ["2026-08-02", "2026-08-03"]);
  });
});

test("getExchangeDailyFlowsForAddress returns only rows for the given address, ascending by date", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NADDR1", "Binance", "Binance -- Exchange");
    upsertExchangeAddress("NADDR2", "Binance", "Binance -- Cold Wallet");
    bumpExchangeDailyFlow("2026-09-02", "NADDR1", 500_000, 200_000);
    bumpExchangeDailyFlow("2026-09-01", "NADDR1", 1_000_000, 0);
    bumpExchangeDailyFlow("2026-09-01", "NADDR2", 9_000_000, 9_000_000);
    const rows = getExchangeDailyFlowsForAddress("NADDR1", 30);
    assert.deepEqual(rows, [
      { date: "2026-09-01", inflow: 1_000_000, outflow: 0 },
      { date: "2026-09-02", inflow: 500_000, outflow: 200_000 },
    ]);
  });
});

test("getExchangeDailyFlowsForAddress caps to the most recent `days` rows, ascending", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NADDR3", "Cryptopia", "Cryptopia -- Exchange");
    for (const d of ["2026-08-01", "2026-08-02", "2026-08-03"]) {
      bumpExchangeDailyFlow(d, "NADDR3", 1, 0);
    }
    const rows = getExchangeDailyFlowsForAddress("NADDR3", 2);
    assert.deepEqual(rows.map((r) => r.date), ["2026-08-02", "2026-08-03"]);
  });
});

test("getExchangeList returns one row per exchange_name with address_count and 7-day totals", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NLIST1", "Upbit", "Upbit -- Exchange");
    upsertExchangeAddress("NLIST2", "Upbit", "Upbit -- Cold Wallet");
    const today = new Date().toISOString().slice(0, 10);
    bumpExchangeDailyFlow(today, "NLIST1", 1_000_000, 100_000);
    bumpExchangeDailyFlow(today, "NLIST2", 2_000_000, 0);
    const row = getExchangeList().find((r) => r.exchange_name === "Upbit");
    assert.equal(row.address_count, 2);
    assert.equal(row.inflow_7d, 3_000_000);
    assert.equal(row.outflow_7d, 100_000);
  });
});

test("exchange_addresses and exchange_daily_flows are isolated between mainnet and testnet", () => {
  networkContext.run("mainnet", () => {
    upsertExchangeAddress("NISO1", "HitBTC", "HitBTC");
  });
  networkContext.run("testnet", () => {
    assert.equal(getExchangeAddresses().find((r) => r.address === "NISO1"), undefined);
  });
});

test("getBlocksHeightRange returns null/null when no blocks are cached, and the actual min/max otherwise", () => {
  networkContext.run("testnet", () => {
    getDb().exec("DELETE FROM blocks");
    assert.deepEqual(getBlocksHeightRange(), { minHeight: null, maxHeight: null });
  });
  networkContext.run("mainnet", () => {
    getDb().exec("DELETE FROM blocks");
    upsertBlock(500, 500, JSON.stringify({ height: 500 }));
    upsertBlock(510, 510, JSON.stringify({ height: 510 }));
    upsertBlock(505, 505, JSON.stringify({ height: 505 }));
    assert.deepEqual(getBlocksHeightRange(), { minHeight: 500, maxHeight: 510 });
  });
});

test("getBlocksInRange returns rows within [from, to] ascending by height", () => {
  networkContext.run("mainnet", () => {
    upsertBlock(700, 700, JSON.stringify({ height: 700, marker: "a" }));
    upsertBlock(705, 705, JSON.stringify({ height: 705, marker: "b" }));
    upsertBlock(710, 710, JSON.stringify({ height: 710, marker: "c" }));
    const rows = getBlocksInRange(701, 709);
    assert.deepEqual(rows.map((r) => r.height), [705]);
  });
});

test("mosaic queries fill a live row's missing height/time_stamp from the archive and sort by it", () => {
  networkContext.run("mainnet", () => {
    upsertMosaicArchive(1000001, "old", "coin", "C", "archived", 0, 1, 1, 1000, 111);
    upsertMosaicArchive(2000001, "new", "coin", "C", "archived", 0, 1, 1, 2000, 222);
    // Same mosaic as the newer archive row, as the live refresh stores it.
    upsertMosaic("new", "coin", "C", "live", 0, 5, 1, null, null);

    const rows = getMosaicsWithArchive(10, 0);
    assert.deepEqual(rows.map((r) => r.namespace), ["new", "old"]);
    assert.equal(getMosaicsWithArchiveCount(), 2);
    for (const m of [rows[0], getMosaicByNsAndName("new", "coin"), getMosaicsByNamespace("new")[0]]) {
      assert.equal(m.description, "live");
      assert.equal(m.supply, 5);
      assert.equal(m.height, 2000);
      assert.equal(m.time_stamp, 222);
    }
  });
});

test("a redefined mosaic appears once, using its newest archive row", () => {
  networkContext.run("mainnet", () => {
    upsertMosaicArchive(3000001, "old", "coin", "C", "redefined", 0, 1, 1, 3000, 333);
    const rows = getMosaicsWithArchive(10, 0);
    assert.equal(rows.length, getMosaicsWithArchiveCount());
    assert.equal(rows[0].description, "redefined");
    assert.equal(getMosaicByNsAndName("old", "coin").height, 3000);
    assert.equal(getMaxMosaicArchiveNo(), 3000001);
  });
});

test("live mosaics and namespaces are stored once per name, not per node id", () => {
  upsertMosaic("dup", "coin", "C", "first", 0, 5, 1, null, null);
  upsertMosaic("dup", "coin", "C", "second", 0, 9, 1, null, null);
  const mosaics = getCachedMosaics(1000).filter((m) => m.namespace === "dup");
  assert.deepEqual(mosaics.map((m) => m.supply), [9]);

  upsertNamespace("dupns", "OWNER", 1);
  upsertNamespace("dupns", "OWNER", 2);
  const namespaces = getCachedNamespaces(1000).filter((n) => n.fqn === "dupns");
  assert.deepEqual(namespaces.map((n) => n.height), [2]);
});
