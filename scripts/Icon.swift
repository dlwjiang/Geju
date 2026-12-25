import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let directory = URL(fileURLWithPath:CommandLine.arguments[1])
let dev = CommandLine.arguments[2]=="dev"
let colors = CGColorSpace(name: CGColorSpace.sRGB)!
for points in [16,32,128,256,512] {
    for retina in [1,2] {
        let px = points*retina, u = CGFloat(px)/1024
        let g = CGContext(data:nil,width:px,height:px,bitsPerComponent:8,bytesPerRow:px*4,space:colors,
                          bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        g.scaleBy(x:u,y:u)
        func rect(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat,_ r:CGFloat) -> CGPath {
            CGPath(roundedRect:CGRect(x:x,y:y,width:w,height:h),cornerWidth:r,cornerHeight:r,transform:nil)
        }
        func rgb(_ n:Int)->CGColor {
            CGColor(srgbRed:CGFloat(n>>16)/255,green:CGFloat((n>>8)&255)/255,blue:CGFloat(n&255)/255,alpha:1)
        }
        let base = rect(87,87,850,850,192)
        g.addPath(base)
        g.clip()
        let gradient = CGGradient(colorsSpace:colors,colors:[rgb(0x363531),rgb(0x111211)] as CFArray,locations:[0,1])!
        g.drawLinearGradient(gradient,start:CGPoint(x:475,y:946),end:CGPoint(x:475,y:78),options:[])
        g.addPath(base)
        g.setLineWidth(13)
        g.setStrokeColor(rgb(0x484641))
        g.strokePath()
        let paths=[rect(266,254,105,516,23),rect(266,671,193,99,23),rect(266,254,193,99,23),
                   rect(653,254,105,516,23),rect(565,671,193,99,23),rect(565,254,193,99,23)]
        g.setFillColor(rgb(dev ? 0xe5b884:0xece8dc))
        for path in paths { g.addPath(path); g.fillPath() }
        g.addPath(rect(428,462,168,100,18))
        g.setFillColor(rgb(dev ? 0xffe4c2:0xe6b57d))
        g.fillPath()
        let file = "icon_\(points)x\(points)" + (retina == 2 ? "@2x" : "") + ".png"
        let url = directory.appendingPathComponent(file)
        let dest = CGImageDestinationCreateWithURL(url as CFURL,UTType.png.identifier as CFString,1,nil)!
        CGImageDestinationAddImage(dest,g.makeImage()!,nil)
        precondition(CGImageDestinationFinalize(dest))
    }
}
