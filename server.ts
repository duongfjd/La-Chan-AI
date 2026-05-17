import "dotenv/config";
import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import nodemailer from "nodemailer";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Email Status API
  app.get("/api/email-config-status", (req, res) => {
    const user = (process.env.EMAIL_USER || "").trim();
    const pass = (process.env.EMAIL_PASS || "").trim();
    
    res.json({
      configured: !!(user && pass),
      user: user ? `${user.split('@')[0].slice(0, 3)}***@${user.split('@')[1]}` : "Chưa nhập",
      passLength: pass.length,
      isAppPassFormat: pass.length === 16 || (pass.length === 19 && pass.includes(' '))
    });
  });

  // Email API
  app.post("/api/send-alert", async (req, res) => {
    const { to, alert } = req.body;

    if (!to || !alert) {
      return res.status(400).json({ error: "Missing recipient or alert data" });
    }

    const user = (process.env.EMAIL_USER || "").trim();
    const pass = (process.env.EMAIL_PASS || "").trim();

    // Check if email config is present
    if (!user) {
      return res.status(500).json({ error: "Thiếu biến EMAIL_USER trong Secrets" });
    }
    if (!pass) {
      return res.status(500).json({ error: "Thiếu biến EMAIL_PASS trong Secrets" });
    }

    try {
      const severityMap: Record<string, string> = {
        'LOW': 'Thấp',
        'MEDIUM': 'Bình thường',
        'HIGH': 'Cao',
        'CRITICAL': 'Nguy hiểm'
      };
      const severityLabel = severityMap[alert.severity] || alert.severity;

      const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: {
          user: user,
          pass: pass,
        },
      });

      const attachments = [];
      let htmlContent = `
          <div style="font-family: sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #e11d48;">Phát hiện bạo lực học đường!</h2>
            <p><strong>Loại:</strong> ${alert.type === 'SOS_MANUAL' ? 'SOS Khẩn cấp' : (alert.type === 'TEST' ? 'Kiểm tra hệ thống' : 'Tự động phát hiện')}</p>
            <p><strong>Mức độ:</strong> ${severityLabel}</p>
            <p><strong>Mô tả:</strong> ${alert.description}</p>
            <p><strong>Thời gian:</strong> ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</p>
            <p><strong>Vị trí:</strong> ${alert.location.cameraName || "Chưa đặt tên"}</p>
      `;

      if (alert.evidenceImage && alert.evidenceImage.startsWith('data:image')) {
        const base64Data = alert.evidenceImage.split(',')[1];
        attachments.push({
          filename: 'evidence.jpg',
          content: base64Data,
          encoding: 'base64',
          cid: 'evidenceImage'
        });
        htmlContent += `<div style="margin-top: 20px;"><img src="cid:evidenceImage" alt="Bằng chứng" style="width: 100%; max-width: 500px; border-radius: 8px;" /></div>`;
      }

      htmlContent += `
            <hr style="margin-top: 30px;" />
            <p style="font-size: 12px; color: #666;">Đây là email tự động từ hệ thống Lá Chắn AI. Vui lòng kiểm tra ứng dụng để biết thêm chi tiết.</p>
          </div>
      `;

      const mailOptions = {
        from: `"Lá Chắn AI Security" <${user}>`,
        to: to,
        subject: `🚨 CẢNH BÁO BẠO LỰC: ${severityLabel}`,
        html: htmlContent,
        attachments: attachments
      };

      await transporter.sendMail(mailOptions);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Error sending email:", error);
      
      if (error.message.includes('535')) {
        return res.status(401).json({ 
          error: "Sai mật khẩu Gmail. Bạn phải sử dụng 'Mật khẩu ứng dụng' (App Password) 16 ký tự, không phải mật khẩu đăng nhập thông thường." 
        });
      }
      
      res.status(500).json({ error: "Không thể gửi email. Vui lòng kiểm tra lại cấu hình Secrets." });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
