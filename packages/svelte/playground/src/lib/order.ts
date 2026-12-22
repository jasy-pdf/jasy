export interface Line {
  item: string;
  quantity: number;
  price: number;
}

export interface Order {
  number: string;
  customer: string;
  lines: Line[];
}

export const order: Order = {
  number: "2026-0142",
  customer: "Northwind Bakery",
  lines: [
    { item: "Espresso beans, 1 kg", quantity: 3, price: 24.5 },
    { item: "Milk frother", quantity: 1, price: 89 },
    { item: "Paper cups, 500 pcs", quantity: 2, price: 31.2 },
  ],
};

export const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR" }).format(value);
