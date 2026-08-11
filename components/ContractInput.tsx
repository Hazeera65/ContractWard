"use client";

import { useState } from "react";

const SAMPLE_CONTRACT = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract VulnerableVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        require(balances[msg.sender] >= amount, "insufficient balance");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "transfer failed");
        balances[msg.sender] -= amount; // state updated AFTER external call: reentrancy
    }
}
`;

interface Props {
  onAnalyze: (input: { sourceCode?: string; address?: string }) => void;
  busy: boolean;
}

export function ContractInput({ onAnalyze, busy }: Props) {
  const [mode, setMode] = useState<"paste" | "address">("paste");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "paste") {
      if (code.trim()) onAnalyze({ sourceCode: code });
    } else if (address.trim()) {
      onAnalyze({ address: address.trim() });
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex gap-2 text-sm">
        <button
          type="button"
          onClick={() => setMode("paste")}
          className={`rounded-md px-3 py-1.5 ${mode === "paste" ? "bg-accent text-bg" : "border border-border text-slate-300"}`}
        >
          Paste source
        </button>
        <button
          type="button"
          onClick={() => setMode("address")}
          className={`rounded-md px-3 py-1.5 ${mode === "address" ? "bg-accent text-bg" : "border border-border text-slate-300"}`}
        >
          Contract address
        </button>
        {mode === "paste" && (
          <button
            type="button"
            onClick={() => setCode(SAMPLE_CONTRACT)}
            className="ml-auto rounded-md px-3 py-1.5 text-slate-400 hover:text-accent"
          >
            Load sample (vulnerable)
          </button>
        )}
      </div>

      {mode === "paste" ? (
        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Paste Solidity source code here..."
          spellCheck={false}
          className="h-80 w-full resize-y rounded-lg border border-border bg-panel p-4 font-mono text-sm text-slate-100 outline-none focus:border-accent"
        />
      ) : (
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="0x..."
          spellCheck={false}
          className="w-full rounded-lg border border-border bg-panel p-4 font-mono text-sm text-slate-100 outline-none focus:border-accent"
        />
      )}

      <button
        type="submit"
        disabled={busy || (mode === "paste" ? !code.trim() : !address.trim())}
        className="self-start rounded-md bg-accent px-5 py-2.5 font-medium text-bg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? "Analyzing..." : "Run hybrid analysis"}
      </button>
    </form>
  );
}
