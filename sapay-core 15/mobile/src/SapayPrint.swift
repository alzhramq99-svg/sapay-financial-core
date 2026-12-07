import Capacitor
import CoreImage
import UIKit

final class SapayPrintViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SapayPrintPlugin())
    }
}

@objc(SapayPrintPlugin)
public final class SapayPrintPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SapayPrintPlugin"
    public let jsName = "SapayPrint"
    // Capacitor imports the Objective-C method initializer as failable.
    public let pluginMethods: [CAPPluginMethod] = {
        guard let method = CAPPluginMethod(name: "printA4", returnType: CAPPluginReturnPromise) else { return [] }
        return [method]
    }()
    private var presenting = false

    @objc func printA4(_ call: CAPPluginCall) {
        // The bridge accepts structured display values only, not markup, files, or URLs.
        guard let json = call.getString("document"), json.utf8.count <= 4096,
              let document = try? JSONDecoder().decode(PrintDocument.self, from: Data(json.utf8)),
              document.isValid else {
            call.reject("Invalid A4 document", "INVALID_DOCUMENT")
            return
        }
        DispatchQueue.main.async {
            guard !self.presenting, UIPrintInteractionController.isPrintingAvailable else {
                call.reject("Printing is unavailable", "PRINT_UNAVAILABLE")
                return
            }
            guard let pdf = document.pdf() else {
                call.reject("Unable to render A4 document", "PRINT_RENDER")
                return
            }
            let printer = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.orientation = .portrait
            info.jobName = "SApay Demo A4"
            printer.printInfo = info
            printer.printingItem = pdf
            self.presenting = true
            let shown = printer.present(animated: true) { _, completed, error in
                self.presenting = false
                printer.printingItem = nil
                if error != nil {
                    call.reject("Printing did not finish", "PRINT_FAILED")
                } else {
                    call.resolve(["completed": completed])
                }
            }
            if !shown {
                self.presenting = false
                printer.printingItem = nil
                call.reject("Unable to open the print sheet", "PRINT_UNAVAILABLE")
            }
        }
    }
}

private struct PrintDocument: Decodable {
    struct Row: Decodable {
        let label: String
        let value: String
        let ltr: Bool
    }
    let title: String
    let notice: String
    let rtl: Bool
    let rows: [Row]
    let qr: String?

    var isValid: Bool {
        guard (1...100).contains(title.count), (1...160).contains(notice.count),
              (1...10).contains(rows.count),
              rows.allSatisfy({ (1...80).contains($0.label.count) && (1...128).contains($0.value.count) }) else {
            return false
        }
        guard let qr else { return true }
        return qr.utf8.count <= 100 &&
            qr.range(of: #"^SAPAY-DEMO:[0-9]{6}:POS-DEMO-[A-Fa-f0-9-]{36}$"#, options: .regularExpression) != nil
    }

    @MainActor func pdf() -> Data? {
        let paper = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
        let width = paper.width - 88
        let navy = UIColor(red: 10.0 / 255, green: 22.0 / 255, blue: 51.0 / 255, alpha: 1)
        let gold = UIColor(red: 201.0 / 255, green: 162.0 / 255, blue: 39.0 / 255, alpha: 1)
        var codeImage: CGImage?
        if let qr {
            let data = Data(qr.utf8)
            guard let generator = CIFilter(name: "CIQRCodeGenerator", parameters: [
                "inputMessage": data, "inputCorrectionLevel": "M"
            ]), let output = generator.outputImage,
            let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
            codeImage = image
        }

        return UIGraphicsPDFRenderer(bounds: paper).pdfData { context in
            context.beginPage()
            UIColor.white.setFill()
            context.cgContext.fill(paper)
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = .center
            paragraph.baseWritingDirection = rtl ? .rightToLeft : .leftToRight
            let logoURL = Bundle.main.url(forResource: "sapay-handoff-circular", withExtension: "jpg", subdirectory: "public/icons")
            if let logoURL, let logo = UIImage(contentsOfFile: logoURL.path) {
                let frame = CGRect(x: (paper.width - 56) / 2, y: 42, width: 56, height: 56)
                context.cgContext.saveGState()
                UIBezierPath(ovalIn: frame).addClip()
                logo.draw(in: frame)
                context.cgContext.restoreGState()
            } else {
                NSString(string: "SApay").draw(in: CGRect(x: 44, y: 54, width: width, height: 40),
                    withAttributes: [.font: UIFont.boldSystemFont(ofSize: 24), .foregroundColor: navy, .paragraphStyle: paragraph])
            }
            NSString(string: title).draw(in: CGRect(x: 44, y: 114, width: width, height: 58),
                withAttributes: [.font: UIFont.boldSystemFont(ofSize: 24), .foregroundColor: navy, .paragraphStyle: paragraph])
            gold.setFill()
            context.cgContext.fill(CGRect(x: 44, y: 176, width: width, height: 2))

            var y: CGFloat = 194
            for row in rows {
                let labelStyle = NSMutableParagraphStyle()
                labelStyle.alignment = rtl ? .right : .left
                labelStyle.baseWritingDirection = rtl ? .rightToLeft : .leftToRight
                let valueStyle = NSMutableParagraphStyle()
                valueStyle.alignment = labelStyle.alignment
                valueStyle.baseWritingDirection = row.ltr ? .leftToRight : labelStyle.baseWritingDirection
                NSString(string: row.label).draw(in: CGRect(x: 44, y: y, width: width, height: 19),
                    withAttributes: [.font: UIFont.systemFont(ofSize: 12), .foregroundColor: UIColor.darkGray, .paragraphStyle: labelStyle])
                y += 19
                let value = NSString(string: row.value)
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: UIFont.systemFont(ofSize: 15, weight: .semibold), .foregroundColor: navy, .paragraphStyle: valueStyle
                ]
                let lineHeight = ceil(value.boundingRect(with: CGSize(width: width, height: 90),
                    options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attributes, context: nil).height)
                value.draw(with: CGRect(x: 44, y: y, width: width, height: lineHeight),
                    options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attributes, context: nil)
                y += lineHeight + 10
            }
            if let image = codeImage {
                let scale: CGFloat = 5
                let side = CGFloat(image.width) * scale
                context.cgContext.saveGState()
                context.cgContext.interpolationQuality = .none
                UIImage(cgImage: image).draw(in: CGRect(x: (paper.width - side) / 2, y: y + 30, width: side, height: side))
                context.cgContext.restoreGState()
            }
            NSString(string: notice).draw(in: CGRect(x: 44, y: 752, width: width, height: 58),
                withAttributes: [.font: UIFont.systemFont(ofSize: 12), .foregroundColor: UIColor.darkGray, .paragraphStyle: paragraph])
        }
    }
}
