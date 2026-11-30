import os
import pandas as pd
import numpy as np

sample_dir = r"c:\DataPulse-AI\backend\sample_data"
os.makedirs(sample_dir, exist_ok=True)

# 1. Clean Customers CSV
df_clean = pd.DataFrame({
    "customer_id": [f"CUST-{1000 + i}" for i in range(50)],
    "full_name": [f"Customer {chr(65 + (i % 26))}{i}" for i in range(50)],
    "signup_date": pd.date_range("2026-01-01", periods=50, freq="D").strftime("%Y-%m-%d"),
    "account_tier": ["Enterprise", "Pro", "Free", "Starter", "Enterprise"] * 10,
    "lifetime_spend": np.round(np.random.uniform(500.0, 15000.0, size=50), 2),
    "active": [True] * 40 + [False] * 10,
})
df_clean.to_csv(os.path.join(sample_dir, "clean_customers.csv"), index=False)

# 2. Dirty Transactions CSV (contains missing values, duplicates, and extreme statistical outliers)
np.random.seed(42)
amounts = list(np.random.normal(loc=120.0, scale=25.0, size=95))
amounts.extend([9850.0, 12400.0, 15200.0, -450.0, 0.0])  # Extreme outliers

emails = [f"user{i}@example.com" for i in range(70)] + [None] * 30  # 30% nulls

df_dirty = pd.DataFrame({
    "transaction_id": [f"TX-{10000 + (i if i < 90 else 10001)}" for i in range(100)], # Contains duplicates
    "customer_email": emails,
    "transaction_amount": amounts,
    "currency": ["USD"] * 85 + ["EUR"] * 10 + [None] * 5,
    "payment_method": ["Credit Card", "Wire Transfer", "PayPal", "ACH", "Crypto"] * 20,
    "risk_score": np.random.uniform(1.0, 99.0, size=100),
})
df_dirty.to_csv(os.path.join(sample_dir, "dirty_transactions.csv"), index=False)

# 3. Multi-Sheet Inventory & Logistics Workbook (.xlsx)
df_products = pd.DataFrame({
    "sku": [f"SKU-{2000 + i}" for i in range(40)],
    "product_name": [f"DataPulse Server Blade Node #{i+1}" for i in range(40)],
    "unit_price": np.round(np.random.uniform(120.0, 2400.0, size=40), 2),
    "stock_quantity": np.random.randint(0, 500, size=40),
    "warehouse_location": ["US-East", "US-West", "EU-Central", "AP-South"] * 10,
    "reorder_needed": [False] * 32 + [True] * 8,
})

df_suppliers = pd.DataFrame({
    "supplier_id": [f"SUP-{100 + i}" for i in range(15)],
    "supplier_name": [f"Global Micro Component Corp #{i+1}" for i in range(15)],
    "country": ["USA", "Taiwan", "Germany", "Japan", "South Korea"] * 3,
    "lead_time_days": [7, 14, 21, 10, 5] * 3,
    "reliability_score": np.round(np.random.uniform(85.0, 99.8, size=15), 1),
})

df_warehouses = pd.DataFrame({
    "warehouse_code": ["WH-US-EAST", "WH-US-WEST", "WH-EU-CENTRAL", "WH-AP-SOUTH"],
    "city": ["Ashburn", "Santa Clara", "Frankfurt", "Singapore"],
    "total_capacity_sqft": [150000, 200000, 120000, 180000],
    "utilization_pct": [88.5, 92.1, 76.4, 84.0],
    "climate_controlled": [True, True, True, True],
})

excel_path = os.path.join(sample_dir, "inventory_products.xlsx")
with pd.ExcelWriter(excel_path, engine="openpyxl") as writer:
    df_products.to_excel(writer, sheet_name="Products", index=False)
    df_suppliers.to_excel(writer, sheet_name="Suppliers", index=False)
    df_warehouses.to_excel(writer, sheet_name="Warehouses", index=False)

# 4. IoT Telemetry CSV (High-velocity telemetry with thermal spikes, vibration anomalies, and null dropouts)
np.random.seed(101)
base_time = pd.date_range("2026-11-28 00:00:00", periods=120, freq="min")
temps = list(np.random.normal(loc=42.0, scale=3.5, size=115))
temps.extend([98.5, 104.2, 112.0, -15.0, 108.9])  # Thermal anomalies

vibrations = list(np.random.normal(loc=60.0, scale=5.0, size=116))
vibrations.extend([285.0, 310.5, 295.0, 320.0])  # Mechanical resonance anomalies

pressures = list(np.random.normal(loc=105.0, scale=4.0, size=112))
pressures.extend([None] * 8)  # Sensor telemetry dropouts

devices = [f"EDGE-SENSOR-0{1 + (i % 5)}" for i in range(120)]

df_iot = pd.DataFrame({
    "reading_id": [f"READ-{1000 + i}" for i in range(120)],
    "device_id": devices,
    "timestamp": base_time.strftime("%Y-%m-%dT%H:%M:%SZ"),
    "temperature_celsius": temps,
    "vibration_hz": vibrations,
    "pressure_psi": pressures,
    "battery_pct": np.random.randint(15, 100, size=120),
    "firmware_version": ["v2.4.1", "v2.4.2", "v2.5.0"] * 40,
})
df_iot.to_csv(os.path.join(sample_dir, "iot_telemetry.csv"), index=False)

# 5. Empty File
with open(os.path.join(sample_dir, "empty_dataset.csv"), "w") as f:
    pass

# 6. Invalid File format
with open(os.path.join(sample_dir, "invalid_file.txt"), "w") as f:
    f.write("This is a raw text file without structured tabular delimiters.")

print("Sample datasets generated successfully!")
