"use client";

import { useState, useEffect } from "react";

export default function InvoiceEditor() {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState("");
  const [header, setHeader] = useState<any>(null);
  const [lineItems, setLineItems] = useState<any[]>([]);
  const [message, setMessage] = useState("");
  const [headerList, setHeaderList] = useState<any[]>([]);
  const [toast, setToast] = useState<{message: string, type: "success" | "error"} | null>(null);


  

  const handleUpload = async () => {
    if (!file) return;

    setLoading(true);
    setProgress(0);
    setStatusText("");
    setHeader(null);
    setLineItems([]);
    setMessage("");

    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch("http://localhost:5000/upload", {
      method: "POST",
      body: formData,
    });

    if (!res.body) {
      setMessage("Streaming not supported by browser");
      setLoading(false);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");

      for (let i = 0; i < events.length - 1; i++) {
        const event = events[i].trim();
        if (!event.startsWith("data:")) continue;

        const jsonStr = event.replace("data:", "").trim();
        const payload = JSON.parse(jsonStr);

        if (payload.progress !== undefined) {
          setProgress(payload.progress);
        }

        if (payload.message) {
          setStatusText(payload.message);
        }

        if (payload.result) {
          setHeaderList(payload.result.SalesOrderHeader);
          setLineItems(payload.result.SalesOrderDetail || []);
          setLoading(false);
        }
      }

      buffer = events[events.length - 1];
    }
  };


  // Header change for multiple headers
const handleHeaderChange = (index: number, key: string, value: any) => {
  const newHeaders = [...headerList];
  newHeaders[index][key] = value;
  setHeaderList(newHeaders);
};

// Line item change (already supports line_total calculation)
const handleLineItemChange = (index: number, key: string, value: any) => {
  const newItems = [...lineItems];
  if (["quantity", "unit_price"].includes(key)) value = Number(value);
  newItems[index][key] = value;
  if (["quantity", "unit_price"].includes(key)) {
    newItems[index].line_total = newItems[index].quantity * newItems[index].unit_price;
  }
  setLineItems(newItems);

  // Update total for all headers (optional: sum of all line items)
  const total = newItems.reduce((sum, item) => sum + (item.line_total || 0), 0);
  const newHeaders = headerList.map(h => ({ ...h, total_amount: total }));
  setHeaderList(newHeaders);
};


  const handleSave = async () => {
  setLoading(true);
  const payload = { SalesOrderHeader: headerList, SalesOrderDetail: lineItems };

  try {
    const res = await fetch("http://localhost:5000/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Save failed");

    setToast({ message: "Saved successfully!", type: "success" });
  } catch (err) {
    console.error(err);
    setToast({ message: "Save failed.", type: "error" });
  }

  setLoading(false);

  // Auto-hide after 3 seconds
  setTimeout(() => setToast(null), 3000);
};


  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-100 via-purple-50 to-pink-50 p-8 font-sans">
      <div className="max-w-6xl mx-auto bg-white p-8 rounded-2xl shadow-lg">
        <h1 className="text-4xl font-bold mb-6 text-center text-indigo-700">Invoice Extraction App</h1>

        {/* File Upload */}
        <div className="flex flex-col items-start gap-2 mb-6">
          <label className="cursor-pointer bg-gradient-to-r from-blue-500 to-indigo-600 text-white px-6 py-3 rounded-full shadow hover:shadow-lg hover:from-indigo-600 hover:to-blue-500 transition duration-300">
            Choose Invoice (.xlsx)
            <input
              type="file"
              accept=".xlsx"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="hidden"
            />
          </label>
          {file && <span className="text-gray-700 mt-1">{file.name}</span>}
          <button
            onClick={handleUpload}
            disabled={loading || !file}
            className="bg-green-500 px-6 py-3 rounded-full text-white shadow hover:bg-green-600 hover:shadow-lg transition duration-300"
          >
            {loading ? "Processing..." : "Upload & Extract"}
          </button>
        </div>

       {/* Progress + Status */}
{progress > 0 && (
  <div className="mb-6">
    <div className="w-full bg-gray-200 rounded-full h-4 overflow-hidden">
      <div
        className="bg-pink-500 h-4 transition-all duration-300"
        style={{ width: `${progress}%` }}
      />
    </div>

    {statusText && (
      <p className="text-center text-pink-700 mt-2 font-medium">
        {progress}% — {statusText}
      </p>
    )}
  </div>
)}

        {message && <p className="text-red-600 mb-4">{message}</p>}

    {/* Header Table */}
{headerList.length > 0 && (
  <div className="mb-6">
    <h2 className="text-2xl font-semibold mb-4 text-indigo-700">Header Information</h2>
    <div className="overflow-x-auto">
      <table className="min-w-full border border-gray-300 rounded-lg overflow-hidden">
        <thead className="bg-indigo-100">
          <tr>
            {Object.keys(headerList[0]).map((col) => (
              <th key={col} className="border px-4 py-2 text-left">{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {headerList.map((headerItem, idx) => (
            <tr key={idx} className="hover:bg-indigo-50">
              {Object.entries(headerItem).map(([key, value]) => (
                <td key={key} className="border px-2 py-1">
                  <input
                    type={key.toLowerCase().includes("date")
                      ? "date"
                      : key.toLowerCase().includes("amount") ? "number" : "text"}
                    value={value as any}
                    onChange={(e) => handleHeaderChange(idx, key, e.target.value)}
                    className="w-full p-1 border rounded focus:outline-none focus:ring-1 focus:ring-indigo-400"
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
)}


       {/* Line Items Table */}
{lineItems.length > 0 && (
  <div>
    <h2 className="text-2xl font-semibold mb-4 text-indigo-700">Line Items</h2>
    <div className="overflow-x-auto">
      <table className="min-w-full border border-gray-300 rounded-lg overflow-hidden">
        <thead className="bg-indigo-100">
          <tr>
            {Object.keys(lineItems[0]).map((col) => (
              <th key={col} className="border px-4 py-2 text-left">{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lineItems.map((item, index) => (
            <tr key={index} className="hover:bg-indigo-50">
              {Object.entries(item).map(([key, value]) => (
                <td key={key} className="border px-2 py-1">
                  <input
                    type={["quantity", "unit_price", "line_total"].includes(key) ? "number" : "text"}
                    value={value as any}
                    onChange={(e) => handleLineItemChange(index, key, e.target.value)}
                    className="w-full p-1 border rounded focus:outline-none focus:ring-1 focus:ring-indigo-400"
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
)}
        {/* Save Button */}
        {headerList.length > 0 && lineItems.length > 0 && (
          <div className="mt-6 flex justify-center">
            <button
              onClick={handleSave}
              disabled={loading}
              className="bg-indigo-600 text-white px-8 py-3 rounded-full shadow hover:bg-indigo-700 hover:shadow-xl transition duration-300 text-lg font-medium"
            >
              {loading ? "Saving..." : "Save Invoice"}
            </button>
          </div>
        )}
      </div>
       {/* ----------------- TOAST COMPONENT ----------------- */}
    {toast && (
      <div
        className={`fixed top-6 right-6 px-6 py-3 rounded shadow-lg text-white transition-opacity duration-500 ${
          toast.type === "success" ? "bg-green-500" : "bg-red-500"
        }`}
      >
        {toast.message}
      </div>
    )}
    </div>    
  );
}
