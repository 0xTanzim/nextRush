export function methodToId(method: string): number {
  switch (method) {
    case 'GET':
      return 0;
    case 'POST':
      return 1;
    case 'PUT':
      return 2;
    case 'DELETE':
      return 3;
    case 'PATCH':
      return 4;
    case 'HEAD':
      return 5;
    case 'OPTIONS':
      return 6;
    case 'CONNECT':
      return 7;
    case 'TRACE':
      return 8;
    case 'QUERY':
      return 9;
    default:
      return -1;
  }
}

export function isBodylessMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
}

export function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}
