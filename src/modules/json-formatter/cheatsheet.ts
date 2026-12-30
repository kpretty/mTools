export interface JsonPathExample {
  expression: string;
  label: string;
  detail: string;
}

export const JSONPATH_EXAMPLES: JsonPathExample[] = [
  {
    expression: "$.store.book[*].author",
    label: "提取数组全部字段",
    detail: "获取 store.book 下所有书籍的 author",
  },
  {
    expression: "$..price",
    label: "递归深度搜索",
    detail: "匹配任意层级中名为 price 的字段",
  },
  {
    expression: "$.items[?(@.count > 1)]",
    label: "数值条件过滤",
    detail: "筛选 items 中 count 大于 1 的对象",
  },
  {
    expression: "$.store.book[?(@.price < 10 && @.active == true)]",
    label: "组合逻辑过滤",
    detail: "多条件 && 筛选低价且上架的书籍",
  },
  {
    expression: "$.store.book[0]",
    label: "首项索引",
    detail: "提取数组第 1 个元素",
  },
  {
    expression: "$.store.book[-1]",
    label: "末项负索引",
    detail: "提取数组最后一个元素",
  },
  {
    expression: "$.store.book[0:2]",
    label: "数组切片",
    detail: "提取索引 0 到 2（不含 2）的子数组",
  },
  {
    expression: "$.store.book[0,2]",
    label: "联合索引",
    detail: "同时提取第 1 项与第 3 项",
  },
];

// Preserve exact 64-bit integer literals as raw string without JS Number precision loss!
export const RAW_SAMPLE_JSON = `{"requestId":"req_mtools_demo","snowflakeId":1234567890123456789,"store":{"book":[{"id":1234567890123456789,"author":"Martin Kleppmann","title":"Designing Data-Intensive Applications","price":8.95,"active":true},{"id":1844674407370955161,"author":"Steve Klabnik","title":"The Rust Programming Language","price":14.5,"active":true},{"id":9007199254740993,"author":"Jim Blandy","title":"Programming Rust","price":6.5,"active":false}]},"items":[{"name":"Mechanical Keyboard","count":1,"price":199},{"name":"USB-C Cable","count":4,"price":12},{"name":"Monitor Light Bar","count":2,"price":89}]}`;
