/**
 * Biscuit CRM - Dedicated Off-Thread Enterprise Compute Worker
 * Executes heavy GL batch reconciliation, BOM explosions, and multi-entity consolidations
 * without blocking the main React UI thread.
 */

self.onmessage = function (e) {
  const { action, payload, jobId } = e.data;
  const startTime = performance.now();

  if (action === 'BATCH_GL_CONSOLIDATION') {
    const entries = payload.entries || [];
    let debitSum = 0;
    let creditSum = 0;
    const balances = new Map();

    // Each entry is one amount, moved from its credit account to its debit account.
    for (const entry of entries) {
      const amount = Number(entry.amount) || 0;
      if (entry.debitAccount) {
        debitSum += amount;
        balances.set(entry.debitAccount, (balances.get(entry.debitAccount) || 0) + amount);
      }
      if (entry.creditAccount) {
        creditSum += amount;
        balances.set(entry.creditAccount, (balances.get(entry.creditAccount) || 0) - amount);
      }
    }
    const accountBalances = Object.fromEntries(balances);

    const durationMs = (performance.now() - startTime).toFixed(2);
    self.postMessage({
      jobId,
      status: 'COMPLETED',
      result: {
        processedCount: entries.length,
        totalDebits: debitSum,
        totalCredits: creditSum,
        variance: Math.abs(debitSum - creditSum),
        durationMs,
        accountBalances
      }
    });
  } else if (action === 'BOM_MULTI_LEVEL_EXPLOSION') {
    const { bomRecipes, stockLevels, targetQty } = payload;
    const shortageList = [];

    (bomRecipes || []).forEach(recipe => {
      const needed = (recipe.quantityPerUnit || 1) * targetQty;
      const onHand = stockLevels[recipe.componentSku] || 0;
      if (onHand < needed) {
        shortageList.push({
          componentSku: recipe.componentSku,
          required: needed,
          available: onHand,
          shortage: needed - onHand
        });
      }
    });

    const durationMs = (performance.now() - startTime).toFixed(2);
    self.postMessage({
      jobId,
      status: 'COMPLETED',
      result: {
        shortageCount: shortageList.length,
        shortageList,
        durationMs
      }
    });
  } else {
    self.postMessage({ jobId, status: 'UNKNOWN_ACTION' });
  }
};
