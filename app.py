from flask import Flask, request, jsonify , Response
import time
import pandas as pd
import tempfile
from groq import Groq
import os
from flask_cors import CORS
import json
import re
import sqlite3

def init_db():
    conn = sqlite3.connect("invoices.db")
    cursor = conn.cursor()

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS sales_order_header (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_number TEXT,
        invoice_date TEXT,
        vendor_name TEXT,
        vendor_address TEXT,
        customer_name TEXT,
        total_amount REAL,
        tax_amount REAL,
        currency TEXT
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS sales_order_detail (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        header_id INTEGER,
        product_name TEXT,
        quantity INTEGER,
        unit_price REAL,
        line_total REAL,
        FOREIGN KEY (header_id) REFERENCES sales_order_header(id)
    )
    """)

    conn.commit()
    conn.close()


app = Flask(__name__)
CORS(app)

# Initialize Groq client
client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

# Helper: Read Excel and extract header + line items
def read_invoice_excel(file_path, max_lines=50):
    # Read header tab
    header_df = pd.read_excel(file_path, sheet_name="SalesOrderHeader")
    header_json = header_df.to_dict(orient="records")  # list of dicts

    # Read line items tab
    detail_df = pd.read_excel(file_path, sheet_name="SalesOrderDetail")
    detail_df = detail_df.head(max_lines)  # limit rows to prevent 413
    detail_json = detail_df.to_dict(orient="records")

    return header_json, detail_json

# Helper: Convert Excel JSON to text for LLM
def create_llm_text(header_json, detail_json):
    text = "Extract invoice data from the following:\n\nHEADER:\n"
    for h in header_json:
        for k, v in h.items():
            text += f"{k}: {v}\n"

    text += "\nLINE ITEMS:\n"
    for d in detail_json:
        text += ", ".join([f"{k}: {v}" for k, v in d.items()]) + "\n"

    # Limit total length to prevent 413
    return text[:3000]

# Helper: Call Groq LLM
def call_groq_llm(invoice_text):
    prompt = f"""
You are an AI that extracts structured data from sales invoices.
Return ONLY valid JSON in this format:

{{
  "SalesOrderHeader": [
    {{
      "invoice_number": "",
      "invoice_date": "",
      "vendor_name": "",
      "vendor_address": "",
      "customer_name": "",
      "total_amount": "",
      "tax_amount": "",
      "currency": ""
    }}
  ],
  "SalesOrderDetail": [
    {{
      "product_name": "",
      "quantity": "",
      "unit_price": "",
      "line_total": ""
    }}
  ]
}}

Invoice data:
\"\"\"{invoice_text}\"\"\"
"""

    response = client.chat.completions.create(
        model="llama-3.3-70b-versatile",
        messages=[{"role": "user", "content": prompt}],
        temperature=0
    )

    content = response.choices[0].message.content.strip()

    # Strip ```json or ``` markers if present
    content = re.sub(r"^```json\s*", "", content)
    content = re.sub(r"^```", "", content)
    content = re.sub(r"```$", "", content)
    
    try:
        return json.loads(content)
    except json.JSONDecodeError:
        # fallback if parsing fails
        return {"error": "Failed to parse JSON from LLM response", "raw": content}

def stream_invoice_processing(file_path):
    # STEP 1: Read Excel
    yield f"data: {json.dumps({'progress': 10, 'message': 'Reading Excel'})}\n\n"
    header_json, detail_json = read_invoice_excel(file_path)

    time.sleep(0.3)

    # STEP 2: Prepare LLM text
    yield f"data: {json.dumps({'progress': 30, 'message': 'Preparing LLM input'})}\n\n"
    invoice_text = create_llm_text(header_json, detail_json)

    time.sleep(0.3)

    # STEP 3: Call Groq LLM
    yield f"data: {json.dumps({'progress': 60, 'message': 'Calling LLM'})}\n\n"
    structured_data = call_groq_llm(invoice_text)

    time.sleep(0.3)

    # STEP 4: Done
    yield f"data: {json.dumps({'progress': 100, 'message': 'Completed', 'result': structured_data})}\n\n"

# Flask endpoint
@app.route("/upload", methods=["POST"])
def upload_invoice():
    file = request.files.get("file")
    if not file:
        return jsonify({"error": "No file uploaded"}), 400

    with tempfile.NamedTemporaryFile(delete=False, suffix=".xlsx") as tmp:
        file.save(tmp.name)
        # header_json, detail_json = read_invoice_excel(tmp.name)
        # invoice_text = create_llm_text(header_json, detail_json)
        # structured_data = call_groq_llm(invoice_text)

    return Response(
        stream_invoice_processing(tmp.name),
        mimetype="text/event-stream"
    )

@app.route("/save", methods=["POST"])
def save_invoice():
    data = request.json
    headers = data.get("SalesOrderHeader", [])
    details = data.get("SalesOrderDetail", [])

    if not headers or not details:
        return jsonify({"error": "Missing data"}), 400

    conn = sqlite3.connect("invoices.db")
    cursor = conn.cursor()

    try:
        header = headers[0]

        # 🔥 FIX: flatten if nested list
        if isinstance(header, list):
            header = header[0]

        cursor.execute("""
            INSERT INTO sales_order_header
            (invoice_number, invoice_date, vendor_name, vendor_address,
             customer_name, total_amount, tax_amount, currency)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            header.get("invoice_number"),
            header.get("invoice_date"),
            header.get("vendor_name"),
            header.get("vendor_address"),
            header.get("customer_name"),
            header.get("total_amount"),
            header.get("tax_amount"),
            header.get("currency")
        ))

        header_id = cursor.lastrowid

        for item in details:
            cursor.execute("""
                INSERT INTO sales_order_detail
                (header_id, product_name, quantity, unit_price, line_total)
                VALUES (?, ?, ?, ?, ?)
            """, (
                header_id,
                item.get("product_name"),
                item.get("quantity"),
                item.get("unit_price"),
                item.get("line_total")
            ))

        conn.commit()
        return jsonify({"status": "saved", "invoice_id": header_id}), 200

    except Exception as e:
        conn.rollback()
        print("DB Save Error:", e)
        return jsonify({"error": "Database save failed"}), 500

    finally:
        conn.close()

if __name__ == "__main__":
    init_db()
    app.run(debug=True)
