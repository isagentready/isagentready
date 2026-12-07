import type { ReactElement } from "react";
import { Footer } from "../../src/layout/footer.tsx";
import { group } from "../support.tsx";

export default {
  title: "Page/Footer",
  component: Footer,
  parameters: {
    docs: {
      description: {
        component:
          "Site footer with logo, link groups, and copyright. Responsive layout with stacked columns on mobile.",
      },
    },
  },
};

export const Minimal = group(0, (): ReactElement => (
  <>
    <Footer id="footer-single-minimal" />
  </>
));

export const WithLinks = group(1, (): ReactElement => (
  <>
    <Footer
      id="footer-single-with-links"
      links={
        <>
          <div className="space-y-2">
            <h4 className="text-label mb-3">PRODUCT</h4>
            <a href="/scan" className="block text-sm text-base-content/60 hover:text-base-content">
              Scanner
            </a>
            <a
              href="/rankings"
              className="block text-sm text-base-content/60 hover:text-base-content"
            >
              Rankings
            </a>
            <a href="/about" className="block text-sm text-base-content/60 hover:text-base-content">
              About
            </a>
          </div>
          <div className="space-y-2">
            <h4 className="text-label mb-3">RESOURCES</h4>
            <a href="/docs" className="block text-sm text-base-content/60 hover:text-base-content">
              Documentation
            </a>
            <a href="/blog" className="block text-sm text-base-content/60 hover:text-base-content">
              Blog
            </a>
            <a href="/faq" className="block text-sm text-base-content/60 hover:text-base-content">
              FAQ
            </a>
          </div>
          <div className="space-y-2">
            <h4 className="text-label mb-3">COMPANY</h4>
            <a
              href="/privacy"
              className="block text-sm text-base-content/60 hover:text-base-content"
            >
              Privacy
            </a>
            <a href="/terms" className="block text-sm text-base-content/60 hover:text-base-content">
              Terms
            </a>
            <a
              href="/contact"
              className="block text-sm text-base-content/60 hover:text-base-content"
            >
              Contact
            </a>
          </div>
        </>
      }
    >
      {/* The Phoenix story renders an empty inner block next to the links slot. */}{" "}
    </Footer>
  </>
));

export const WithSocial = group(2, (): ReactElement => (
  <>
    <Footer
      id="footer-single-with-social"
      links={
        <>
          <div className="space-y-2">
            <h4 className="text-label mb-3">PRODUCT</h4>
            <a href="/scan" className="block text-sm text-base-content/60 hover:text-base-content">
              Scanner
            </a>
            <a
              href="/rankings"
              className="block text-sm text-base-content/60 hover:text-base-content"
            >
              Rankings
            </a>
          </div>
        </>
      }
    >
      <div className="flex items-center gap-4 mt-4">
        <a
          href="https://github.com"
          className="text-base-content/40 hover:text-base-content transition-colors"
          aria-label="GitHub"
        >
          <span className="ph-github-logo-fill size-5" />
        </a>
        <a
          href="https://twitter.com"
          className="text-base-content/40 hover:text-base-content transition-colors"
          aria-label="Twitter"
        >
          <span className="ph-x-logo-fill size-5" />
        </a>
        <a
          href="https://linkedin.com"
          className="text-base-content/40 hover:text-base-content transition-colors"
          aria-label="LinkedIn"
        >
          <span className="ph-linkedin-logo-fill size-5" />
        </a>
      </div>
    </Footer>
  </>
));
