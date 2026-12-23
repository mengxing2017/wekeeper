import {expect,it} from 'vitest'
import {receiptReturn,receiptsHref} from './receipts-location'
it('keeps only a safe local return destination and list filters',()=>{
 expect(receiptReturn('https://outside.example/admin?view=source-receipts')).toBe('/admin?view=source-receipts')
 expect(receiptReturn('/admin?view=source-route-configurations&rm_page=2&rm_search=单位&route=unexpected')).toBe('/admin?view=source-route-configurations&rm_page=2&rm_search=%E5%8D%95%E4%BD%8D')
 expect(receiptReturn('/admin?view=source-receipts&view=outside')).toBe('/admin?view=source-receipts')
 expect(new URL(receiptsHref('route/1','/admin?view=source-receipts'),window.location.origin).searchParams.get('route')).toBe('route/1')
})
